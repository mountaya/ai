# MountayaGeo, MountayaElements and MountayaNavigation

Read this before computing with the geo layer, showing a map, an elevation profile or a table, or navigating. Type names, parameters and behaviour are a snapshot of version `0.2.0` taken 2026-12. Every snippet here is one of the package README's, which its gate compiles, or one call the README states: verify there, at https://github.com/mountaya/sdk-swift.

## Contents

1. [Traits, platforms and keys](#traits-platforms-and-keys)
2. [The geo layer](#the-geo-layer)
3. [A map](#a-map)
4. [What a map draws](#what-a-map-draws)
5. [Camera, queries and events](#camera-queries-and-events)
6. [Your organization, the watermark and the readout](#your-organization-the-watermark-and-the-readout)
7. [Controls, panels and search](#controls-panels-and-search)
8. [Elevation profile, tables and a place's card](#elevation-profile-tables-and-a-places-card)
9. [Navigation](#navigation)
10. [Tests with no renderer and no device](#tests-with-no-renderer-and-no-device)
11. [Traps to avoid](#traps-to-avoid)

## Traits, platforms and keys

| Product | Builds on | What runs where | Trait |
| --- | --- | --- | --- |
| `MountayaGeo` | Every platform, Linux included | Everything, everywhere | None |
| `MountayaElements` | Every platform | `MapEngine` everywhere; `MapView` and every view over it in an iPhone or iPad app | `Elements` |
| `MountayaNavigation` | Every platform | `DeviceNavigationEngine` everywhere; `DeviceLocationSource` wherever the platform reads a position but tvOS, and `SpeechNavigationVoice` in an iPhone, iPad or Mac Catalyst app | None |

- An iPhone or iPad app keeps `MapView` and the views over it when it runs on a Mac with Apple silicon or in visionOS's compatibility mode. A native macOS, Mac Catalyst, tvOS, watchOS or visionOS target cannot link them: it takes `MapEngine` for a map's state and draws with the platform's own frameworks.
- The views are SwiftUI. A UIKit app hosts one in a `UIHostingController`.
- Navigation takes no trait and links nothing beyond the platform's own frameworks, so a navigation app with no map resolves no MapLibre.
- An app declares MapLibre itself only to reach the `MLNMapView` that `MapView`'s `onReady` hands back, and then within the package's range, `7.0.0..<8.0.0` at `0.2.0`.
- A CarPlay app takes the client, the geo layer, the navigation engine and `MapView` in the CarPlay window, and fills the CarPlay templates from `NavigationState` itself: no CarPlay interface ships in the package.
- A Kotlin Multiplatform app takes the client, the geo layer and the map's engine for its shared code from the Kotlin SDK (`mountaya-sdk-kotlin` skill), and on iOS hosts this package's map view and navigation engine over a Swift `Mountaya` of its own, the values crossing as the app converts them.
- Keys: search, routing and every Data API result drawn on a map go through the Data API, under a session token, and the map's catalog, base map and content come from the Tile API. The data elements read an itinerary through your cache, which calls `getItinerary` on the Map Studio API. Each method's doc comment names the scope its key needs, and the `mountaya-auth` skill says what each scope reaches.

## The geo layer

```swift
import Foundation
import MountayaGeo

// A rule is a function over the wire's own values: a position is `[longitude, latitude]`.
let line: [[Double]] = [[6.8652, 45.9237], [6.8752, 45.9287], [6.9271, 45.9682]]
let meters = routeLengthMeters(line)

// A value is written for its reader, in their language and their units, never the device's.
let units = UnitPreferences(language: "fr-FR", length: .metric)
print(formatDistance(meters, units: units), formatLngLat(line[0]) ?? "")

// A time of day is the locale's own, on its own clock, in the zone you name: 오후 1:00 in Korean.
let arrival = Date(timeIntervalSince1970: 1_773_446_400)
print(
  formatDateTime(arrival, locale: "ko-KR", timeZone: "Pacific/Auckland", timeLength: .short) ?? "")
```

- Every rule is a function at the module's top level, named as the other SDKs name it, and answers the numbers and words they answer for the same input: the contract's fixtures prove each one.
- A position that names no place is answered, never thrown on: a distance is `NaN`, a printed position `nil`.
- The language is always yours to pass. Numbers, dates and times of day are written through Foundation in the locale you name. `formatDateTime(_:locale:timeZone:dateLength:timeLength:)` writes an instant's date at a `DateLength`, its time of day at a `TimeLength`, `.short` or `.medium`, or both, joined as the locale joins them, on the locale's own 12- or 24-hour clock whatever the device is set to, in the IANA zone you name, and the long date where you name no length. A zone the platform's data lacks writes nil: a legacy name such as `Asia/Calcutta` writes as its zone on Apple platforms, and nil on a Linux server without `tzdata-legacy`.
- A date in French, whatever its region, is set in French typography, which the locale services leave undone: the first of a month beside a month written as a word is `1er`, the first in the zone you name (`1er janv. 2027`, `vendredi 1er janvier 2027`), a date in digits keeps its number (`01/01/2027`), and every space inside the date, the one joining it to a time of day among them, is a no-break space, so it never breaks across two lines. A readout's dates and the time slider's moment are written the same way. Every other language reads as its locale services write it.
- The elements' words, colours, glyphs and paint are the contract's tables, read as values you restyle on a copy: `resolveBundle(_:language:overrides:)`, `ElementTokens.standard`, `GlyphSet`, `MapPaint.standard`, `poiStyleOf(_:)`. A glyph set of your own is drawn alone or chained over a bundled one. The README's geo layer section shows each.
- A template the elements hand several values takes each by its placeholder's name, `filledText("{min} to {max}", values: ["min": "3", "max": "8"])`, wherever a language's words put it; a placeholder no value names is written as it stands.

The terrain under a point is read off the elevation tiles by rules you can call yourself, as the map's readout reads it. `elevationTilesAt(_:source:)` names the tiles a point needs at the source's deepest zoom, its TileJSON's `maxzoom`, on tiles of the catalogue's `elevation.tile_size`, and `terrainFromElevationTiles(_:source:tiles:)` reads the height at the point and one ten-thousandth of a degree to its north, south, east and west, each the bilinear mix of the four pixel centres around it, and the slope and the aspect over the four neighbours. The tiles are the Tile API's `getElevationTile`, and its TileJSON, `getElevationTileJson`, states the `encoding`, the `maxzoom` and the template, both printed as `TileTemplates` addresses. Decoding a tile's image into pixels is the platform's own codec's, ImageIO and Core Graphics, which the rules never call: an `ElevationTile` holds the red, green and blue bytes, three a pixel, row by row from the north, its alpha dropped. A tile not among `tiles` reads no terrain, nil:

```swift
import MountayaGeo

// The tiles the terrain at a point is read off, by their address.
let source = ElevationSource(encoding: .mapbox, tileSize: 512, zoom: 15)
let here = [6.8652, 45.9237]
// Each tile's RGB bytes, as your image codec reads them; zeros stand in for them here.
let tiles = elevationTilesAt(here, source: source).map { tile in
  ElevationTile(z: tile.z, x: tile.x, y: tile.y, pixels: [UInt8](repeating: 0, count: 512 * 512 * 3))
}
let terrain = terrainFromElevationTiles(here, source: source, tiles: tiles)

// A pixel's height, and the direction a bearing faces.
let sea = decodeElevation([1, 134, 160], encoding: .mapbox)
let facing = terrain?.aspect.flatMap(aspectCardinal)

// A depth of snow in inches for an imperial reader, a humidity in a French one's pattern.
let imperial = UnitPreferences(language: "en", length: .imperial)
print(
  terrain?.elevation ?? 0, sea ?? 0, facing?.rawValue ?? "", formatSnowfall(35, units: imperial),
  formatHumidity(54.6, units: UnitPreferences(language: "fr")))
```

- `decodeElevation(_:encoding:)` reads a pixel's red, green and blue as the source's TileJSON names its `encoding`, `.mapbox` where it names none, -10000 + (R × 65536 + G × 256 + B) × 0.1 meters, or `.terrarium`, R × 256 + G + B / 256 - 32768 meters; an encoding it does not name reads no height. `ElevationEncoding` is an open set, as a wire enum is.
- `aspectCardinal(_:)` names the eighth of the compass a bearing falls in, an `AspectCardinal` from `.north` to `.northWest`, a bearing on the edge between two naming the one clockwise of it and one of no finite number naming none.
- `formatHumidity(_:units:)` writes a whole percent in the language's pattern, `55 %` in French, and `formatSnowfall(_:units:)` a snowfall or a depth of snow, whole centimeters in the metric system and inches to one decimal in the imperial, `13.8 in`.

## A map

`MapEngine(client:)` holds what the map shows and builds on every platform, over the app's one client, whose credential and language the map's tiles carry. In an iPhone or iPad app, `MapView(map)` draws it, with `setTerrain()` asked in the view's `.task`. Everywhere, the engine draws by id:

```swift
import MountayaClient
import MountayaElements
import MountayaGeo

@MainActor
func showTrip(on map: MapEngine, itinerary itineraryId: String) async throws {
  // An itinerary by id, the camera framing it once it is drawn; a later call takes its place.
  try await map.setItinerary(itineraryId, fit: CameraFit(padding: PixelPadding(48)))
  // The zones of your credential's scope, each layer at the rank its source layer declares.
  try await map.setZones(true)

  map.addSource(MapSource(id: "trail", kind: .geoJson(GeoJSONFeatureCollection(features: []))))
  map.addLayer(
    MapLayer(
      id: "trail", type: .line, source: "trail",
      rank: LayerRank.poi.rank + 2, paint: ["line-color": "#e64980", "line-width": 4]))
  // A member set to a value replaces the one held, JSON's null included; one left nil is kept.
  try map.editLayer("trail", paint: ["line-color": "#228be6", "line-width": nil])
}
```

- Every engine is `@MainActor` and `@Observable`.
- A new engine draws a blank style until `setTerrain(_:)` shows a terrain of the Tile API's catalog, or `setStyle(_:)` (or `style:`) a style of your own. Named, it shows the one you name; unnamed, the catalog's first. The variant is the one `setTerrainVariant(_:)` asks for, else `MapEngine(terrainVariant:)`, `.light` unless you pass another. Neither is read from your organization. Its camera starts at zoom 0 over `[0, 0]` until you pass `camera:` or frame what it draws.
- Every request the map makes for itself (its style, tiles, sprites and glyphs) is given your client's credential and language where it goes to the Tile API, and nothing where it goes to any other host a style names. `MapEngine(transformRequest:)` is your own hook over those requests, called first.
- Those requests leave through MapLibre's own loader, not the client: a tile asked for before the first session token lands goes out under the key alone, MapLibre repeats a failed tile on its own schedule, and no `onResponse` hears of it.
- MapLibre's request hook is one per process: each map shown sends its own client's credential to that client's Tile API, two maps whose clients share one Tile API with different credentials send the credential of the map shown last, a credential never follows a redirect to another host, and with no map shown no request carries one.
- The labels speak the engine's `labelLanguage:`, else the language your client sends as `Accept-Language`, else the device's. No language is read from your organization.
- `MapView`'s `onReady` hands back MapLibre's `MLNMapView` once its first style is loaded, for anything the view does not wrap. `onTap` hands you each tap, with the marker it fell on, and `onCameraChange` each camera at rest, the README's one line inside a view that holds what it writes:

```swift
import MountayaElements
import MountayaGeo
import SwiftUI

struct TripMap: View {
  let map: MapEngine
  @State private var picked: String?
  @State private var camera: CameraPose?

  var body: some View {
    MapView(map, onTap: { tap in picked = tap.marker }, onCameraChange: { camera = $0 })
  }
}
```

## What a map draws

```swift
import MountayaClient
import MountayaElements

@MainActor
func showSnow(on map: MapEngine) async throws {
  let catalogue = try await map.loadLayers()
  print(catalogue.terrains.map(\.slug))
  try await map.setOverlay("snow-depth")
  try await map.addEnrichment("avalanche-risk")
  map.setLayerVisibility("avalanche-risk-fills", visible: false)
  for key in map.drawnLayerKeys() where key == "labels" {
    map.setKeyVisibility(key, visible: false)
  }
  map.setAccessRestrictionsVisibility(false)
}
```

- Each call draws in a slot of its own: an itinerary, a collection, the itineraries or the zones of your scope, or a specification you hold, under a name of yours (`setSpecification(_:named:)`). The latest call for a slot draws, and one that answers after a later call answers `false`.
- A call is withdrawn by cancelling its task, as SwiftUI's `.task` does when its view goes away, and its slot goes back to the call it superseded.
- `setTerrain(_:)` and `setTerrainVariant(_:)` switch the base map whole, and everything the map draws is drawn again on the new one, a layer you added by hand included. A base map that does not arrive leaves the one shown.
- `loadLayers()` reads the layers catalog once, which lists the terrains, overlays and enrichments your credential draws. A map draws one classic overlay at a time (`setOverlay(_:)`) and stacks enrichments over it (`addEnrichment(_:)`). Your word on a layer, or on every layer of a concept, is kept across a base-map switch.
- An itinerary's restricted stretches are hatched beside its line until `setAccessRestrictionsVisibility(false)` hides them.
- A Data API result is drawn under an id of its own, asked through your client or handed over as you hold it (`addIsochrones(_:fit:)` and its siblings), and results of one kind accumulate until you remove or clear them. Three geometry slots draw over the rest: a preview and the emphasis of the leg a reader points at, just above the itinerary's line, and the highlight of what the reader picked, above everything (`setGeometry(_:in:)`).
- `addSource(_:)` and `addLayer(_:)` draw your own data. A layer's rank decides its place, never the order code added it: `LayerRank` names the contract's bands, and a band of your own sits between two of them.

Markers stand above everything the map draws, each a pin carrying a glyph of the engine's set, and the camera can be held to a pan lock and a zoom range. A command the map cannot take throws a `MapError` saying what to pass instead, and leaves the map as it was:

```swift
import MountayaElements
import MountayaGeo

@MainActor
func showHut(on map: MapEngine) throws {
  try map.addMarker(MapMarker(id: "hut", position: [6.8652, 45.9237], glyph: "hut", label: "Refuge"))
  // A member left nil keeps the one the marker holds, and the marker keeps its place.
  try map.editMarker("hut", color: "#e64980")
  // [west, south, east, north]: the camera stays within it, and nil lifts it.
  try map.setMaxBounds([6.7, 45.8, 7.0, 46.0])
  // A limit left out is kept, and one released goes back to MapLibre's own, 0 and 25.5.
  try map.setZoomBounds(min: 8, max: 17)
  try map.setZoomBounds(max: .released)
}
```

## Camera, queries and events

```swift
import MountayaElements
import MountayaGeo

@MainActor
func frameValley(on map: MapEngine) async throws {
  try map.ease(to: CameraTarget(center: [6.8652, 45.9237], zoom: 13))
  try map.fitBounds([6.8, 45.8, 6.95, 45.9], with: CameraFit(padding: PixelPadding(48), maxZoom: 15))
  map.zoomIn()
  map.resetNorth()
  // A refusal names its reason, `denied`, `noApi` or `unavailable`, and moves nothing.
  _ = try await map.locate()
}
```

- `jump(to:)`, `ease(to:)` and `fly(to:)` move the camera to the members you state and keep the rest. `setZoomBounds(min:max:)` holds the zoom window, within MapLibre Native's 0 to 25.5.
- `locate()` never asks for location access: a fix your app holds no permission for, or only an approximate one, is refused as `denied`. Asking is your app's flow.
- `features(at:)`, `pois(at:)` and `zones(at:)` answer what the map drew there, never its base map, each a GeoJSON feature with the layer that drew it.
- `credits` lists what the map credits, Mountaya first, which its credit button shows.

```swift
import MountayaClient
import MountayaElements

@MainActor
func listen(to map: MapEngine) async {
  for await event in map.events() {
    switch event {
    case .featureTap(_, let features):
      print(features.map(\.layer))
    case .accessRefused(let status, _):
      print("access refused: \(status)")
    case .failure(let url, _, let cause?):
      print("never left: \(url), \(cause)")
    case .layersChange(let catalogue):
      print(catalogue?.terrains.map(\.slug) ?? [])
    default:
      break
    }
  }
}
```

`events()` tells a `MapEvent` of each kind: a tap, `.tap`, and a long press, `.longTap`, the features a tap lands on, `.featureTap`, a hovering pointer on an iPad, `.featureHover`, a refusal of access (a `401`, `402` or `403`) and its end, `.accessRefused` and `.accessRestored`, a failure of one of the map's own requests, `.failure`, whose `cause` is what a read of your client's credential threw where the request never left for want of one, and a change of the layers catalogue, `.layersChange`, carrying the catalogue held after it. A refusal stands in `state.isAccessRequired` until the source it came from loads again.

## Your organization, the watermark and the readout

A map reads its organization for one thing, the watermark. `MapView` asks for it when it first draws the map, `loadOrganization()`, through the core's `postOrganizationLookup` with your client's publishable key in the body and no credential sent, and you can ask too:

```swift
import MountayaClient
import MountayaElements
import MountayaGeo
import SwiftUI

@MainActor
func brand(_ map: MapEngine) async throws -> String {
  // One read per publishable key and origin, shared by every map; nil for a client holding none.
  let organization = try await map.loadOrganization()
  return [organization?.name ?? "", map.organization?.white_label == true ? "white label" : ""]
    .joined(separator: " ")
}

@MainActor
func readState(_ map: MapEngine) -> String {
  // Where the map's read of its organization stands, in the contract's five states.
  switch map.organizationRead {
  case .waiting: return "waiting"
  case .answered(let whiteLabel): return whiteLabel ? "white label" : "answered"
  case .failed: return "failed"
  case .timedOut: return "one attempt's budget passed, still asking"
  case .noKey: return "no publishable key, no read"
  }
}

@MainActor
func barTop(_ map: MapEngine, safeAreaTop top: Double) -> Double {
  // A bar of yours across the top of the safe area starts 8 points below the mark's frame while
  // the map's read holds it, by the rule the SDK's own views keep clear by, and at the top once
  // the read answers white label.
  isWatermarkKeptClear(map.organizationRead) ? top + watermarkClearance + 8 : top
}

struct QuietMap: View {
  let map: MapEngine

  // The readout is on unless you turn it off; a long press is told to `events()` either way.
  var body: some View {
    MapView(map, readout: false)
  }
}
```

- The read is made once per publishable key and Map Studio API origin for as long as the process lives, and shared by every map whose client holds that key there, so a client pointed at staging never shares an answer with one pointed at production: a read in flight is waited on, and an answer is kept, which `organization` then holds. A read that fails, or reaches the transport's own time budget, is kept by nobody: every load waiting on it throws what it failed with, and the next load reads again.
- A client holding no publishable key, one holding a share token or a secret key among them, reads nothing: `loadOrganization()` answers nil and never throws, a closed map's included, since the key is checked before the map's closing, and `organizationRead` stands at `.noKey` from the map's making. A closed map whose client holds a key reads nothing more: it answers the organization it held, and throws a `MapError` of kind `closed` where it held none.
- *The watermark.* `MapView` draws the Mountaya watermark in the top-left corner of the map's safe area, the part of the map the device leaves visible, without the status bar, a notch, the Dynamic Island or any other inset the system reports, so a map drawn full bleed under `ignoresSafeArea()` shows it below the status bar. The corner is the one the reader sees at the top left, in a right-to-left layout too: the mark, the readout and the marker's label are placed by the map's points, which run from its left edge. The safe area is the inset the system reports through the window, never one your layout sets: a `safeAreaInset` or a controller's `additionalSafeAreaInsets` moves nothing. It is never the on-screen keyboard, which UIKit keeps out of the window's safe area, so a keyboard coming up moves none of the SDK's own interface. It is measured again as the map moves in its window with no layout of its own, in a scroll view, a sheet or under an offset, so the mark keeps to its corner as the map moves. It is the contract's `watermark` artwork, clipped to the map, over the canvas, the base map, the layers and the markers and under a marker's label, the popups, the readout among them, and the panels.
- *Its frame is published*, in `MountayaGeo`, so you lay nothing of your own over it, under the four top-level names every native Mountaya SDK publishes it under: `watermarkWidth`, 180 points, `watermarkHeight`, 180 × 58 / 138, about 76, `watermarkInset`, -4, from the safe area's top-left corner on both axes, and `watermarkClearance`, the inset and the height, how far below the safe area's top the frame ends.
- While the first read waits it draws no mark, for one attempt's time budget at most, 35 seconds unless your client names another: once that budget has passed with no answer it draws the mark, even while the read is retried, until an answer says white label. Once the read answers, it draws the mark unless the organization holds white label, `white_label` true; a read that fails or reaches the transport's time budget draws it, a read asked again after a failure keeps it while it waits, and a client holding no publishable key draws it at once. `map.organizationRead` says where the read stands, in the contract's five states: `.waiting`, `.answered(whiteLabel:)`, `.failed`, `.timedOut`, one attempt's budget passed with no answer while further attempts go on, and `.noKey`, a client holding no publishable key, which makes no read.
- *Keep-clear.* Every part of the SDK's own interface keeps to the safe area and clear of the mark's frame from the map's first drawing, while the read waits too, so nothing moves as the mark lands, and gives the corner back only once the read answers white label. A `MapControls` stack in any corner moves clear of the frame by the smallest move, so one in the top-left corner starts below it. A panel opens beside its toggle, and one that would lay over the frame moves below it, never to its right. The label of the marker tapped last is drawn above the mark and never over it: it stands 18 points past its pin toward the end its text runs to, held inside the safe area, then moved clear of the frame by the same smallest move as the readout. A marker whose point leaves the map shows no label, never one held at the map's edge without its pin, and shows it again as its point comes back. The label is written in the `tooltip-fg` token on the `tooltip-bg` token, both read under the scheme in force, its corners rounded at 4 points. The readout is placed clear of the frame too. Where nothing inside the map clears the frame, a card, the label or a panel opens with its top at the frame's bottom and the map's edge cuts it: the mark is never covered. The map's edge cuts the readout's card and a stack's panel, the panel at the map's own rect wherever the stack is laid, so no part of either is drawn past it. Keep your own views clear the same way, and stop a sheet dragged up at the safe area's top plus `watermarkClearance`, as Trail's sheet stops.
- *The rule is public.* `MountayaGeo`'s `isWatermarkKeptClear(_:)` is the rule a host follows to keep its own interface clear of the frame exactly when the SDK keeps its own clear: the stack, its panels, the readout and the marker's label each decide by it. Over `map.organizationRead` it answers `true` from the map's first drawing, while the read waits too, and in every state that draws the mark, and `false` only for `.answered(whiteLabel: true)`, so a view of yours that follows it, as `barTop` above does, holds the corner and gives it back as the SDK's own do. `sdk-kotlin` and `sdk-dart` publish it under the same name; Dart's takes the white label beside the read, since its read carries none.
- *The map's own frame.* `MapView` tells its engine where the map is laid out, and a `MapControls` stack reads the map's safe area and frame from the engine it drives, so a stack laid over a space larger than the map, a map below a header among it, keeps clear of the frame where the map draws it and never of one measured from its own box. A stack over a map no view draws yet, or no more, keeps to the safe area of the space it is laid in and holds the frame there as the map's read holds it, by `isWatermarkKeptClear(_:)`, so nothing moves as the map appears and a white-label answer releases it. A stack given no map, and a `PanelControl` out of any stack, hold the frame as a waiting read holds it, measured from the top-left corner of the safe area of the space they are laid in, the stack's space or the control's window, the inset the system reports.
- *Right to left.* `MapCorner` names physical corners: `.topRight` is the top right a reader sees in either direction, so the default stack and the mark never share a corner, and every frame a part keeps clear of is in those physical coordinates.
- A press opens `https://www.mountaya.com/en/`, `/fr/` or the site's root, by the scope's language, in the device's browser through the system's own opener, never the `openURL` action of the view's environment, and VoiceOver reads it as `watermark.label`. No view, modifier, engine or argument hides, removes or replaces it: white label is your agreement's, and it alone keeps the mark off. Two ways around it are outside what the SDK can tell from a real answer or its own drawing, and Mountaya's terms of use govern both: an `HTTPExchange` of yours that answers the organization read itself, and drawing over the map through the `MLNMapView` that `onReady` hands back, whose snapshot records MapLibre's canvas alone, without the mark.
- *Nothing else is read.* The answer decides the watermark alone, its `white_label`. The controls, the units, the words' and the labels' language, the base map and its variant, and the accent are what your code states, else the SDK's own, never your organization's embed settings or theme, so what a map shows is read off your code and never changes from afar.
- *The readout.* A right-click or a long press opens a readout of its point, 288 points wide, its top-left corner at the point, flipped to the left of it or above it where it would leave the safe area, then moved clear of the watermark's frame by the smallest move, in place of one already open: at zoom 13 and above the point of interest and the zone drawn there, its level as its word alone in the level's colour, and the terrain's altitude, slope and aspect read off the elevation tiles, and below it a note to zoom in; at any zoom the band the classic overlay draws there, as it was read at the press, the overlay named in the scope's language, with the moment the map shows on the clock of the view's environment, followed live while the card is open and written in the time zone the device keeps, never SwiftUI's `\.timeZone` nor a default your app states; and the coordinates, with a button beneath them, tinted in the accent, that copies the latitude then the longitude to five places. It is written in the scope's words, its figures in the SDK's default units in the scope's language, `UnitPreferences(language:)` (the metric system, a speed, degrees and Celsius), the aspect in whole degrees beside its direction's word, `123° · South-East` in English, and holds no place link, no waypoint action and no street-level view. Where the locale services know no zone of the name the device keeps, `formatDateTime` answering nil, the row that would carry a moment is left out: the band's time, the moment's row, and a zone's window, whole, where either bound it states cannot be written. Nothing stands in its place, no moment in UTC, no ISO 8601 string and no empty word.
- At zoom 13 and above the readout reads the elevation tiles of the source the layers catalogue names, `elevation.url`, through your client's tile transport, under the credential the base map is drawn with, a publishable key carrying `tiles` or a share token, and needs no session token. A tap closes it, and so does a camera move as it starts: the reader's gesture as it begins, and a move your app or a control asks for as it is asked. Closing or replacing it cancels its tile reads still out, an answer for a readout since closed or replaced lands nowhere, and a tile that fails leaves it without terrain. `MapView(map, readout: false)` turns it off: nothing opens and nothing is read, and the press is still told to `events()` as `.longTap`.

A view of your own over the top of a full-bleed map starts below `watermarkClearance`, as Trail lays its search box 8 points under the frame:

```swift
import MountayaElements
import MountayaGeo
import SwiftUI

struct SearchOverMap: View {
  let map: MapEngine
  @State private var query = ""
  @State private var confined = true

  var body: some View {
    ZStack(alignment: .top) {
      MapView(map)
        .ignoresSafeArea()
      // The mark's frame ends `watermarkClearance` below the safe area's top: start 8 points under it.
      SearchControl(map: map, query: $query, isConfined: $confined)
        .padding(.horizontal, 12)
        .padding(.top, watermarkClearance + 8)
    }
  }
}
```

## Controls, panels and search

- `MapControls` floats in one corner of the map, top right unless you name another: it takes the map, a flag per control (`zoom`, `compass`, `geolocate`, `layers`, `pois`, `preferences`), the open panel and the unit preferences as bindings, and your own controls in a trailing builder. Each flag is a plain `Bool` with a fixed default, which a flag you leave out takes: `zoom`, `compass`, `layers` and `preferences` are `true`, and `geolocate`, `pois` and `offersTime` are `false`, the set a new organization's embed shows. A flag you state, true or false, stands, and none is read from your organization. The preferences start at `UnitPreferences(language:)`, the SDK's default units in the scope's language, where you bind none. Each control drives the map unless you hand it a handler, and `.disabled(true)` shuts them all. One panel is open at a time, yours included. `DownloadControl` and `DirectionsControl` drive nothing of the map's, so their handler is required. A stack in any corner keeps to the map's safe area, so a full-bleed map needs no padding of yours around it, and moves clear of the watermark's frame by the smallest move, so one in the top-left corner starts below it and keeps that room while the organization read waits. The safe area and the frame are the map's own, read from its engine, so a stack laid over more than the map still stands in the map's corner. `MapCorner` names physical corners, `.topRight` the reader's top right whichever way the text runs.
- `MapControls(_:…offersTime:thumbnail:)` hands the time and the base maps' pictures to the stack's own layers panel, the time offered only where you pass `offersTime: true`. `LayersPanel`, `POIPanel` and `PreferencesPanel` draw the same models as the controls' panels, wherever you place them. A layers panel lists the catalogue in the map studio's sections: the base maps as picture cards, the enrichments as switches, the classic overlays as cards of one category at a time, and, where you offer it, the time, a slider over the forecast window, 71 hours back to 144 ahead, an hour a stop, whose release pins that instant on the map, laid out around the clock SwiftUI's environment carries, `\.mountayaClock`, the system's unless you state your own. Its thumb reads its moment in the time zone the device keeps, whatever `\.timeZone` your views state, beside how far it is from now, and where the locale services know no zone of that name it reads the offset alone, never a moment in UTC or as an ISO string.
- A toggle in a stack opens its panel beside it, toward the inside of the map's safe area and level with the toggle, drawn by the stack over the map and inside that safe area, and a panel beside a toggle in its lower half rises inside it. A panel that would lay over the watermark's frame moves below it, never to its right, offered the room left there, its sections scrolling past it, and where nothing inside the map clears the frame it opens with its top at the frame's bottom and the map's edge cuts what of it cannot scroll into that room: the panel is cut at the map's own rect wherever the stack is laid. A tap on the map closes it. A `PanelControl` outside any stack opens its panel beside its chip, inside its window's safe area and clear of a frame measured from that safe area's top-left corner, held as a waiting read holds it; it opens under its chip only while the control is in no window.
- A panel the stack opens lays out as the embed's, against the safe area's size rather than the screen's, with the toggle's top in it as its top inset: 340 points wide, or the width its corner leaves on a map no wider than 576, no taller than the map less the panel's top inset, and 16 less on that narrow map, under a title row naming it that stays while its body scrolls. The layers panel's cards stand three to a row, 98 by 77, their pictures 52 tall and 40 on the narrow map, and the preferences panel offers each option as a card, two to a row, 152 by 57. Every measure is the contract tokens table's `layout` group. A panel you place outside a stack scrolls within 420 points.
- Every control, row, chip, clear and retry is pressed anywhere in a span of 44 points each way, and draws a ring 2 points wide in the `focus-ring` token while it holds the keyboard's focus, a hardware keyboard's or Full Keyboard Access's, and none after a touch.
- Every view takes its words and glyph sets from the scope around it, `.mountayaScope(_:)`, and its colours from `.mountayaTokens(_:)`, read under the colour scheme in force: a dark scheme draws the tokens' dark values, and a value you state stands in both. The map's markers, the controls and the readout's copy button take the accent from the same tokens, and no colour is read from your organization. A view that speaks also takes `strings:`, words of its own by path, `["controls.zoomIn": "Closer"]`, which replace the scope's for that view alone, and `Glyph` draws in the `control-fg` token unless you hand it a `color:`.

Every rule under the views is Geo's, so a screen of your own reads the same words, tokens and models:

```swift
import MountayaClient
import MountayaGeo

func controlWords() -> [String] {
  // A scope nested in another takes every setting it does not state from it.
  let french = scopeOf(.standard, stating: ElementsScopeStatement(language: .fr, locale: "fr-CH"))
  var tokens = ElementTokens.standard
  tokens.accent = ThemeToken(light: HexColor(hex: "#e9501e"))
  let results: JSONValue = ["one": "{count} résultat", "other": "{count} résultats"]
  return [
    french.word("controls.zoomIn"),
    themeTokenValue(tokens.controlBg, in: .dark).hex,
    countedText(results, count: 1_234, language: .fr) ?? "",
  ]
}
```

`SearchControl(map:query:isConfined:)` is a search box over the Data API's unified search, through your map's client:

- Once the typing pauses (150 ms) a round asks one request per branch, six by default (itineraries, places, ways, points of interest, zones, collections): pass `targets:` with only the branches the screen shows. A round starts confined to the visible area, asks once more everywhere when that finds nothing, and asks again as the camera comes to rest while the list is open.
- A pick frames the result, or flies to its point, and draws the map's search highlight in your accent. `onSelect` takes a pick over; `fetch` sends the requests through a transport of yours; `wording`, a `SearchWording`, words a row's title and second line; and `onError` is handed each branch's failure.
- A failed branch shows a line of its own while the others answer, either way: the elements' word `search.error` beside `search.retry`, never the API's message, which is English whatever the reader's language and stays on the branch's `SearchBranchError` for you to log.
- The list shows while the focus stands anywhere in the control, its box, a filter chip, the scope's toggle, a retry or a row, over a query that is not white space alone and that a pick has not dismissed, so focus moving from the box to a chip keeps the list there. `isSearchListShown(hasFocus:query:isDismissed:)`, public in `MountayaGeo`, answers it, for a list of your own drawn over a `SearchEngine`.
- Hand `engine:` your own `SearchEngine` to hold the search yourself, a typing pause of your own among it: the box drives it and never configures it nor closes it, your engine's configuration standing in for `targets:`, `language:`, `limit:`, `wording:` and `fetch:`. An engine starts unconfined, where the box's own starts confined: build yours with `isConfined: true` to search the visible area.
- A typing pause is a `SearchPause`, built by its failable initializer, nil below zero, so no engine holds one the contract refuses; `SearchPause.standard` is 150 ms. A round's cap is a `SearchLimit`, built from 1 to 50 alone.
- `map.setSearchHighlight(_:accent:)` marks a pick as the box does, in the accent you hand: left out, it is the standard light one, whatever tokens you restyled and whatever scheme is in force, so hand the accent your tokens read under the scheme in force.

`SearchEngine` in `MountayaGeo` is the same search for a list of your own:

```swift
import MountayaClient
import MountayaGeo

@MainActor
func searchHuts(through mountaya: Mountaya) async -> [String] {
  // The engine waits for the typing to pause, asks one request per branch and keeps the latest.
  let search = SearchEngine(
    configuration: SearchConfiguration(
      fetch: { try await mountaya.data.search(input: $0) }, language: dataLanguageFor("fr-CH"),
      targets: [.pois, .places]))
  search.setQuery("refuge")
  for await state in search.subscribe() where state.isSettled {
    search.close()
    // What a list shows under a filter, and what picking a row does to a map.
    return searchListState(state, filter: .places).rows.map { row in
      "\(row.title): \(pickTarget(row.payload).mark == nil ? "unmarked" : "marked")"
    }
  }
  return []
}
```

A pause of your own, and a pick of your own list marked as the box marks one:

```swift
import MountayaClient
import MountayaElements
import MountayaGeo

// A pause below zero builds no `SearchPause`, so no engine holds one the contract refuses.
@MainActor
func patientSearch(through mountaya: Mountaya) -> SearchEngine? {
  guard let pause = SearchPause(.milliseconds(300)) else { return nil }
  return SearchEngine(
    configuration: SearchConfiguration(fetch: { try await mountaya.data.search(input: $0) }),
    isConfined: true, pause: pause)
}

// The accent your tokens read under the scheme in force, never the standard light one.
@MainActor
func mark(_ row: SearchRow, on map: MapEngine, tokens: ElementTokens, scheme: ThemeScheme) {
  map.setSearchHighlight(
    pickTarget(row.payload).mark, accent: themeTokenValue(tokens.accent, in: scheme))
}
```

## Elevation profile, tables and a place's card

An element handed an itinerary's id reads it through `ItineraryResourceEngine`, over a cache you make once per client and hand to every element, so two elements over one itinerary read it once. The cache reads through your client, and the elements never call the network themselves:

```swift
import MountayaClient
import MountayaGeo

let client = try Mountaya(credential: .publishable(key: "pk_live_0a1b"))

// One cache per client: every element reading through it shares its reads.
let itineraries = await ItineraryResourceCache { id, surface in
  try await client.studio.itineraries.getItinerary(
    itinerary_id: id, query: .init { $0.surface = surface }
  ).data
}

// An element handed an id shows every projection at once, once its answer lands.
let profile = await ItineraryResourceEngine(cache: itineraries, itineraryId: "itn_4e5f")
for await resource in await profile.subscribe() {
  guard case .resolved(let itinerary) = resource else { continue }
  print(itinerary.legs.map(\.name), itinerary.waypoints.compactMap(\.name))
  break
}

// Once your app has saved the itinerary, every element over it reads it again.
await itineraries.invalidate(itineraryId: "itn_4e5f")
```

- `ItineraryProfile(itineraryId:cache:map:parts:)` is the stat strip and the elevation curve with its places pinned on it, and, as `parts:` asks, the scales, a band strip, a chip per leg, the card at the cursor and a navigator over the window shown. `ItinerarySegmentTable` states a row per leg, `ItineraryWaypointTable` a row per pass with a chip per service, and `WaypointCard(place:formatCutoffAt:)` one place.
- Each of the three takes your own `ItineraryResourceEngine` in place of the id and the cache, `ItineraryProfile(engine: reading, map: map)`: it shows what the engine reads and never closes it, and you choose the itinerary through the engine's `configure`.
- A scrub over the profile, or a row pointed at, pins a marker on the `map:` you hand it and lights the leg. Elements over one map pin under ids of their own and take down only what they wrote. `onHover` takes those links over, and `.disabled(true)` draws an element and drives nothing.
- A profile's leg chips are buttons where you hand `onSegmentTap`, each press handing over the leg's id, or a collapsed group's `group:` id, as a segment table's row does; `onWaypointTap` hands a place's.
- Each element's words are the scope's, replaced by its own `strings:` where you name a word's path.
- A cut-off, and a place's `date` field, are written only by your `formatCutoffAt`, in the time zone the device keeps. Without it none is shown. Write it with `formatDateTime` in the device's zone, and where the locale services know no zone of that name, `formatDateTime` answering nil, hand none, as Trail hands none: never a writer that answers the instant in UTC, as an ISO string, or an empty word.
- `units:` writes every figure; without it the scope's language in metric.
- A read that fails is handed to `onError`, and the element draws its empty state.
- Call `invalidate(itineraryId:)` on the cache once your app has saved or published the itinerary, so every element over it reads it again.

Trail's writer writes each cut-off in the device's zone, `TimeZone.current.identifier`, its date medium and its time of day short, and is nil where the locale services know no zone of that name, so no cut-off is written:

```swift
import Foundation
import MountayaElements
import MountayaGeo
import SwiftUI

struct Places: View {
  let itineraries: ItineraryResourceCache
  let map: MapEngine

  var body: some View {
    ItineraryWaypointTable(
      itineraryId: "itn_4e5f", cache: itineraries, map: map,
      formatCutoffAt: Self.cutoffWriter(language: "fr-FR", timeZone: TimeZone.current.identifier))
  }

  // The locale services refuse a zone and never an instant, so a zone that writes one moment
  // writes every one, and a writer is made only for a zone they know.
  static func cutoffWriter(language: String, timeZone: String) -> ((Date) -> String)? {
    let written = { (cutoff: Date) in
      formatDateTime(
        cutoff, locale: language, timeZone: timeZone, dateLength: .medium, timeLength: .short)
    }
    guard written(Date(timeIntervalSince1970: 0)) != nil else { return nil }
    return { cutoff in
      guard let text = written(cutoff) else {
        preconditionFailure("the locale services knew \(timeZone) when the writer was made")
      }
      return text
    }
  }
}
```

`WaypointCard` loads a photo, at a web address alone, with `AsyncImage`, or draws it with the view you hand `photo:`, your image loader's or your cache's. A link it draws opens through the `openURL` action of SwiftUI's environment: state your own around the card to take every link over, to open a page in your app, ask first, or note the tap.

```swift
import MountayaElements
import MountayaGeo
import SwiftUI

struct PlaceCard: View {
  let place: ItineraryPlace
  @State private var opened: URL?

  var body: some View {
    WaypointCard(place: place) { photo in
      AsyncImage(url: URL(string: photo.url)) { image in
        image.resizable().scaledToFill()
      } placeholder: {
        ProgressView()
      }
      .frame(height: 140)
      .clipped()
    }
    .environment(
      \.openURL,
      OpenURLAction { url in
        opened = url
        return .handled
      })
  }
}
```

Every figure the elements draw is a rule of `MountayaGeo`'s, so a screen of your own states the same rows and bands:

```swift
import MountayaClient
import MountayaGeo

func roadbook(_ itinerary: RestSchema.ItineraryWithDetails) -> [String] {
  // The projections every data element reads, and the rows a segment table states.
  let resolved = ResolvedItinerary(itinerary)
  let series = buildElevationSeries(resolved.geometry)
  let units = UnitPreferences(language: "fr")
  return itinerarySegmentRows(series, legs: resolved.legs).map { row in
    let band = formatAltitudeRange(
      min: row.metrics.altitudeMin, max: row.metrics.altitudeMax, units: units)
    return "\(row.name): \(formatDistance(row.metrics.sectionDistance, units: units)), \(band)"
  }
}
```

## Navigation

`DeviceNavigationEngine<Request>(route:location:voice:)` follows a route, and builds on every platform the package does: on an iPhone or iPad it reads the device's position and speaks each maneuver in your words. Its route source is your own function over your own client, typically one Data API `directions` request whose steps `readDirectionsSteps(_:coordinateCount:)` reads into a `NavigationRoute`; the engine calls nothing itself. `start(_:)` asks for the first route, and `state` reports its `status` (`idle`, `routing`, `navigating`, `offRoute`, `rerouting`, `arrived`, `failed`), the route followed, the progress and why the last route request failed.

- The engine never asks for a new route on its own. A traveller past 50 m from the route reads `offRoute`, and `reroute(_:)` is the one way to ask for the next route.
- An instruction is a key and its arguments, `stepInstruction(_:)` for a step, and the sentence is yours: `SpeechNavigationVoice(language:words:)`, in an iPhone, iPad or Mac Catalyst app, says what your `words` closure answers in that language, or in the `fallbackLanguage:` you name where the device has no voice for it, once per maneuver, while the traveller is on the route, lowering other apps' audio while it speaks. `prepare()`, `async`, looks the voice up ahead of the first sentence, so a voice made up front and prepared learns what it holds before the first maneuver, and `close()` ends it. `InertNavigationVoice`, the default, says nothing.
- `DeviceLocationSource` reads the device's position, wherever the platform reads one but tvOS, while your app holds the permission, and never asks for it: your app asks, with the `NSLocationWhenInUseUsageDescription` its Info.plist states, its `standing` says where your app stands, and `recheckPermission()` reads it again once your own request is answered. It reads every fix a navigation reads unless you make it `DeviceLocationSource(rate: .walking)`, a `LocationRate` reading a fix once the device has moved 5 m. `ReplayLocationSource(metersPerSecond:)` walks each route at a speed you name, for a demo, each tick read off the route's measure, `positionAtMeters(_:meters:)` over the `FollowedRoute`. `StreamLocationSource` states the positions an `AsyncSequence` of yours yields. `InertLocationSource`, the default, states nothing, and you hand each position to `setPosition(_:)`.
- A failure reaches `onError`, never a throw, and a source or a voice given none drops it: the source's is a `LocationError` whose `kind` is an open set every native SDK names alike, `.providerDisabled`, `.permissionRevoked`, `.platformFailed` with the services' failure as its `cause`, `.backgroundUndeclared`, `.audioUndeclared` and `.noProvider`, which an Apple device never raises; the voice's is a `SpeechError`, `.audioRefused` where the system refuses it the audio session, the sentence said all the same, or `.engineUnavailable`. A `switch` over a kind ends in `default`.
- Background location is your app's to turn on: declare `location` under `UIBackgroundModes`, with the capability its review needs, and `audio` beside it for the voice, and make the source with `DeviceLocationSource(backgroundUpdates: true)`; without `location` the source tells `.backgroundUndeclared` and reads while the app is in use.
- A saved itinerary is followed whole as one route: `readItineraryRoute(_:waypoints:)` joins its segments in their chain order and says every arrival but the last as a `.waypoint`, named by the place standing there, which your words say with `waypoint` and `waypointPlain`.

```swift
import MountayaGeo
import MountayaNavigation

@MainActor
func seams() -> (DeviceLocationSource, SpeechNavigationVoice) {
  // A fix once the device has moved 5 m, each failure told rather than thrown.
  let location = DeviceLocationSource(rate: .walking) { error in
    if let failure = error as? LocationError, failure.kind == .permissionRevoked {
      print("location access withdrawn")
    }
  }
  let voice = SpeechNavigationVoice(
    language: "fr-FR",
    onError: { error in
      if let failure = error as? SpeechError, failure.kind == .audioRefused {
        print("the audio session was refused; the sentence was said all the same")
      }
    }
  ) { instruction in
    instruction.name.map { "Continuez sur \($0)" } ?? "Continuez"
  }
  return (location, voice)
}
```
- On every other platform the engine is the same, with the positions a source states or you hand it, and a voice of your own. `RouteFollowingEngine(route:onChange:)` in `MountayaGeo` is the same navigation with no source and no voice, for an app that links the geo layer alone. Code against the `NavigationEngine` protocol, which all three engines are.

## Tests with no renderer and no device

- `ScriptedMapSurface(drawing: map)` draws the engine's state nowhere and plays what a renderer tells it, a tap, a hover, a frame, a failed request, so a test reads what your map does with no MapLibre.
- `ScriptedNavigationEngine` is the engine in a test, which answers each route request itself and reports exactly what `DeviceNavigationEngine` reports:

```swift
import MountayaGeo

// Every engine is bound to the main actor, and so is a test of one.
try await MainActor.run {
  let navigation = ScriptedNavigationEngine<String>()
  navigation.start("Refuge du Couvercle")
  try navigation.sent[0].answer(
    NavigationRoute(line: [[6.8652, 45.9237], [6.9271, 45.9682]], duration: 5_400))

  try navigation.setPosition([6.9271, 45.9682])
  print(navigation.state.status)  // arrived
}
```

- `InertGeolocation`, `InertLocationSource` and `InertNavigationVoice` stand in for the device. The client's own seam, `HTTPExchange`, is in `references/client.md`.

## Traps to avoid

- Forgetting the trait. `MapView` is refused by the compiler, with a message naming the trait to turn on in the manifest or in Xcode's package settings.
- Linking `MapView` from a Mac Catalyst, native macOS, tvOS, watchOS or visionOS target. Those take `MapEngine` and draw with their own views.
- Declaring MapLibre in the app's manifest for anything but the `MLNMapView` that `onReady` hands back. The trait brings it, and a second declaration becomes your migration on its next release.
- Building a `MapEngine` with no base map and reading the blank map as a credential problem. Call `setTerrain()` or name a style.
- Trying to hide the Mountaya watermark: a view laid over the top-left corner of the map's safe area, a `.clipped()` frame or an offset that pushes the corner out of view, a snapshot of the map shown in its place, an `HTTPExchange` of yours answering the organization read, or a drawing over the map through the `MLNMapView` of `onReady`. No argument turns it off, by design: white label is your organization's agreement, and it alone keeps the mark off, and Mountaya's terms of use govern the two ways around it the SDK cannot tell apart, your own answer to the read and your own drawing over the map. The mark opens its link through the system's own opener, so an `openURL` action of yours never receives it.
- Laying a search box or a toolbar at the top of a full-bleed map and covering the mark, or hard-coding how far down the mark reaches. Under `ignoresSafeArea()` the mark stands below the status bar, its frame ending `watermarkClearance` below the safe area's top: start your overlay below it, as Trail starts its search box at `watermarkClearance + 8`.
- Measuring your overlay's top from a safe area your layout set, a `safeAreaInset` or a controller's `additionalSafeAreaInsets` around the map. The mark measures its corner from the insets the system reports through the window whatever your layout states: lay your overlay from that same safe area, as the snippet under the readout does.
- Expecting the mark to wait for the organization read as long as the read takes. It waits one attempt's time budget, 35 seconds unless your client names another, then is drawn while the read is retried, `.timedOut`, and only a later answer of white label takes it off.
- Moving the mark to the top right in a right-to-left layout, or reading `MapCorner.topRight` as the reader's leading corner. The mark stands at the visual top left whichever way the text runs, and `MapCorner` names physical corners.
- Stating a time zone in the environment, `\.timeZone`, to choose the zone the readout or the time slider's thumb writes its moment in. Both write it in the time zone the device keeps, whatever a view or your process states.
- Expecting a map to follow your organization's embed settings or theme: its controls, its units, its language, its base map or its accent. A map reads `white_label` alone. Each `MapControls` flag takes its fixed default where you leave it out, the zoom, the compass, the layers toggle and the preferences toggle on and the rest off, so state `false` for each control you mean to keep off and `true` for each you mean to add.
- Reading the mark on a white-label organization's map as a defect of the map. Its read failed: the lookup answers `404` for a key carrying neither `publishing` nor `studio-embedded`, a revoked key and a canceled organization's alike, and a failed read draws the mark. Give the map a key carrying `publishing`.
- Calling `postOrganizationLookup` yourself to learn whether the map draws the mark. `loadOrganization()` is the same read, shared with every map of the key and origin, and a second read of your own spends a request the map has already made.
- Handing `terrainFromElevationTiles(_:source:tiles:)` four bytes a pixel, or tiles named by `elevationTilesAt(_:source:)` with no pixels. A tile holds three bytes a pixel, red, green and blue, and one short of its edge reads no terrain.
- Expecting each map in an app to send its own credential. MapLibre's hook is one per process: the map shown last decides.
- Making an `ItineraryResourceCache` per element, or per view render. Make one per client, or every element reads the itinerary again.
- Leaving out `formatCutoffAt` and expecting cut-offs.
- Writing a moment in UTC, as an ISO string, in a form of Foundation's own or as an empty word where the locale services know no zone of the device's name. Hand no cut-off writer there and leave the line out, as the readout and Trail do.
- Writing a cut-off with `Date.formatted` or a `DateFormatter` of your own. A French reader then reads `1 janv.` where the elements write `1er janv.`, and a date that may break across two lines: write it with `formatDateTime`, as Trail's writer does.
- Waiting for the engine to reroute by itself. It reports `offRoute`, and your app calls `reroute(_:)`.
- Writing the spoken sentences in the SDK's place. An instruction is a key and its arguments, and the words are your app's, in the user's language.
- Expecting the SDK to ask for location access, or to keep running in the background. Both are your app's.
- Building a `SearchEngine` and expecting it to search the visible area. It starts unconfined, where `SearchControl`'s own starts confined: pass `isConfined: true`.
- Calling `setSearchHighlight(_:accent:)` with no accent and expecting your tokens' colour. It draws the standard light accent, whatever tokens you restyled and whatever scheme is in force.
- Adding search branches, overlays or enrichments the user did not ask for. Each one is Data API or Tile API usage on every keystroke, pan or zoom.
