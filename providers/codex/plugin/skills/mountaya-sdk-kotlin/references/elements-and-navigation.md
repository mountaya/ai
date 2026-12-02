# mountaya-geo, mountaya-elements and mountaya-navigation

Read this before computing with the geo layer, showing a map, an elevation profile or a table, or navigating. Class names, parameters and behaviour are a snapshot of version `0.2.0` taken 2026-12. Every snippet here is compiled against the modules by the SDK's own build, as the README's are, but for the few marked skipped, which the README's consumer build compiles: verify there, at https://github.com/mountaya/sdk-kotlin.

## Contents

1. [Targets and keys](#targets-and-keys)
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

## Targets and keys

| Module | jvm | Android | iOS (`iosArm64`, `iosSimulatorArm64`) |
| --- | --- | --- | --- |
| `mountaya-geo` | Everything | Everything | Everything |
| `mountaya-elements` | `MapEngine` and the map's state | `MapEngine`, and `MapView` and every composable over it | `MapEngine` and the map's state |
| `mountaya-navigation` | No | `DeviceNavigationEngine`, the location sources and the voices | No |

- The views are Jetpack Compose. A Views app hosts one in a `ComposeView`.
- A Wear OS app, or a car app on Android Auto or Android Automotive, takes the client, the geo layer and the navigation engine, and draws its screen with the platform's own templates from `NavigationState`: no Wear OS or car interface ships in the SDK.
- On iOS, the map view and the navigation engine come from the Swift SDK (`mountaya-sdk-swift` skill), which a Kotlin Multiplatform app's iOS screens host over a Swift `Mountaya` of their own, the values crossing as the app converts them.
- MapLibre is an `api` dependency of `mountaya-elements`, within `[13.7.1, 14.0)` at `0.2.0`, so an app that reaches `MapLibreMap` through `MapView`'s `onReady` declares nothing more.
- Keys: search, routing and every Data API result drawn on a map go through the Data API, under a session token, and the map's catalog, base map and content come from the Tile API. The data elements read an itinerary through your cache, which calls `getItinerary` on the Map Studio API. Each method's documentation names the scope its key needs, and the `mountaya-auth` skill says what each scope reaches.

## The geo layer

```kotlin
import com.mountaya.geo.NavigationRoute
import com.mountaya.geo.ScriptedNavigationEngine
import com.mountaya.geo.TimeLength
import com.mountaya.geo.UnitPreferences
import com.mountaya.geo.formatDateTime
import com.mountaya.geo.formatDistance
import com.mountaya.geo.formatLngLat
import com.mountaya.geo.routeLengthMeters
import kotlin.time.Instant

// A rule is a function over the wire's own values: a position is [longitude, latitude].
val line = listOf(listOf(6.8652, 45.9237), listOf(6.8752, 45.9287), listOf(6.9271, 45.9682))
val meters = routeLengthMeters(line)

// A value is written for its reader, in their language and their units, never the device's.
val units = UnitPreferences(language = "fr-FR")
println("${formatDistance(meters, units)} ${formatLngLat(line[0])}")

// A time of day is the locale's own, on its own clock, in the zone you name: 오후 1:00 in Korean.
val arrival = Instant.parse("2026-03-14T00:00:00Z")
println(formatDateTime(arrival, "ko-KR", "Pacific/Auckland", timeLength = TimeLength.Short))

// In an app's own tests, the scripted engine is the navigation, and the test answers each request.
val navigation = ScriptedNavigationEngine<String>()
navigation.start("Refuge du Couvercle")
navigation.sent[0].answer(NavigationRoute(line = listOf(line[0], line[2]), duration = 5_400.0))
navigation.setPosition(line[2])
println(navigation.state.value.status)
navigation.close()
```

- Every rule is a function at its module's top level, named as the other SDKs name it, and answers the numbers and words they answer for the same input: the contract's fixtures prove each one.
- A position that names no place is answered, never thrown on: a distance is `NaN`, a printed position `null`.
- The language is always yours to pass. Numbers, dates and times of day are written through the platform's locale services in the locale you name.
- `formatDateTime(instant, locale, timeZone, dateLength, timeLength)` writes an instant's date at a `DateLength` (`Short`, `Medium`, `Long`, `Full`), its time of day at a `TimeLength` (`Short`, the hour and the minute, or `Medium`, the second too), or both, joined as the locale joins them, each in the locale's own style and on its own 12- or 24-hour clock whatever the device is set to; naming neither writes the long date. The zone is an IANA name you pass, as the language is, and the text is null for a zone the platform does not know.
- A date in French, whatever its region, is set in French typography, which no platform's locale services apply: the first of a month beside a month written as a word is `1er`, the first in the zone you name (`1er janv. 2027`, `vendredi 1er janvier 2027`), a date in digits keeps its number (`01/01/2027`), and every space inside the date, the one joining it to a time of day among them, is a no-break space, so it never breaks across two lines. The map's readout and the time slider's readout in `mountaya-elements` are written the same way. Every other language reads as its locale services write it.
- An engine reports its state as a `StateFlow`, which a composable collects and any other reader reads.
- The elements' words, colours, glyphs and paint are the contract's tables, as values you restyle on a copy: `WordBundle.elements` folded under your own words by `resolveBundle`, `ElementTokens.standard.copy { }`, `GlyphSet.marker` and `GlyphSet.control` read by `parseGlyph` and painted as `glyphPaint` answers, a licensed set of your own built with `GlyphSet.of` and chained with `GlyphSet.chaining`, `MapPaint.standard.copy { }` and `poiStyleOf`. The README's geo layer section shows each.
- A template the elements hand several values takes each by its placeholder's name, `filledText("{min} to {max}", mapOf("min" to "3", "max" to "8"))`, wherever a language's words put it; a placeholder no value names is written as it stands.

The terrain under a point is read off the elevation tiles by rules you can call yourself, as `MapView`'s readout reads it. `elevationTilesAt` names the addresses of the tiles a point needs at the source's deepest zoom, its TileJSON's `maxzoom`, on tiles of the catalogue's `elevation.tile_size`, and `terrainFromElevationTiles` reads the height at the point and one ten-thousandth of a degree to its north, south, east and west, each the bilinear mix of the four pixel centres around it, and the slope and the aspect over the four neighbours. The tiles are the Tile API's `getElevationTile`, and its TileJSON, `getElevationTileJson`, states the `encoding`, the `maxzoom` and the template, both printed as `TileTemplates` addresses. Decoding a tile's image into pixels is the platform's own codec's, Android's `BitmapFactory` with premultiplication off, which the rules never call: an `ElevationTile` holds one `Int` a pixel, row by row from the north, red, green and blue packed as an Android `Bitmap` hands them. A tile not among `tiles` reads no terrain, null:

```kotlin
import com.mountaya.client.generated.RestSchema
import com.mountaya.geo.ElevationEncoding
import com.mountaya.geo.ElevationSource
import com.mountaya.geo.ElevationTile
import com.mountaya.geo.UnitPreferences
import com.mountaya.geo.aspectCardinal
import com.mountaya.geo.decodeElevation
import com.mountaya.geo.elevationTilesAt
import com.mountaya.geo.formatHumidity
import com.mountaya.geo.formatSnowfall
import com.mountaya.geo.terrainFromElevationTiles

val source = ElevationSource(ElevationEncoding.Mapbox, tileSize = 512, zoom = 15)
val here = listOf(6.8652, 45.9237)
// Each tile's pixels, red, green and blue packed as an Android `Bitmap` hands them; zeros stand in for them here.
val tiles = elevationTilesAt(here, source).map { address -> ElevationTile(address, 512, IntArray(512 * 512)) }
val terrain = terrainFromElevationTiles(here, source, tiles)
println("${terrain?.elevation} ${terrain?.slope} ${terrain?.aspect?.let(::aspectCardinal)?.code}")

// One packed pixel's height, a humidity in a French reader's pattern, and a snowfall in inches.
println(decodeElevation(0x0186A0, ElevationEncoding.Mapbox))
println(formatHumidity(54.6, UnitPreferences("fr")))
println(formatSnowfall(35.0, UnitPreferences("en", length = RestSchema.UnitLength.Imperial)))
```

- `decodeElevation(pixel, encoding)` reads a packed pixel's red, green and blue as the source's TileJSON names its `encoding`, `ElevationEncoding.Mapbox`, which a null encoding reads as, -10000 + (R × 65536 + G × 256 + B) × 0.1 meters, or `ElevationEncoding.Terrarium`, R × 256 + G + B / 256 - 32768 meters; an encoding it does not name reads no height. `ElevationEncoding` is a value class over the wire's text, open as a wire enum is.
- `aspectCardinal(degrees)` names the eighth of the compass a bearing falls in, an `AspectCardinal` from `North` to `NorthWest` whose `code` is the contract's `N` to `NW`, a bearing on the edge between two naming the one clockwise of it and one of no finite number naming none.
- `formatHumidity(percent, units)` writes a whole percent in the language's pattern, `55 %` in French, and `formatSnowfall(centimeters, units)` a snowfall or a depth of snow, whole centimeters in the metric system and inches to one decimal in the imperial, `13.8 in`.

## A map

`MapEngine(mountaya)` holds what the map shows and builds on every target, over the app's one client, whose credential and language the map's tiles carry. On Android, `MapView(map)` draws it in Compose over MapLibre Native, the engine kept in `remember` and `setTerrain()` asked in a `LaunchedEffect`. Everywhere, the engine draws by id:

```kotlin
import com.mountaya.client.Credential
import com.mountaya.client.Mountaya
import com.mountaya.client.generated.TileSchema
import com.mountaya.elements.CameraFit
import com.mountaya.elements.MapEngine
import com.mountaya.elements.MapLayer
import com.mountaya.elements.MapSource
import com.mountaya.geo.GeoJsonFeatureCollection
import com.mountaya.geo.LayerRank
import com.mountaya.geo.PixelPadding
import kotlinx.serialization.json.JsonPrimitive

val mountaya = Mountaya(Credential.Publishable("pk_live_0a1b"), language = "fr")
val map = MapEngine(mountaya)
map.setTerrain()
// An itinerary by id, the camera framing it once it is drawn; a later call takes its place.
map.setItinerary("itn_4e5f", fit = CameraFit(padding = PixelPadding(48.0)))
// The zones of your credential's scope, each layer at the rank its source layer declares.
map.setZones(true)

map.addSource(MapSource("trail", MapSource.Kind.GeoJson(GeoJsonFeatureCollection(emptyList()))))
map.addLayer(
    MapLayer(
        id = "trail",
        type = TileSchema.TileLayerType.Line,
        source = "trail",
        rank = LayerRank.Poi.rank + 2,
        paint = mapOf("line-color" to JsonPrimitive("#e64980"), "line-width" to JsonPrimitive(4)),
    ),
)
// A member set to a value replaces the one held, JsonNull included; one mapped to null is kept.
map.editLayer("trail", paint = mapOf("line-color" to JsonPrimitive("#228be6"), "line-width" to null))
println(map.state.value.layers.map { it.id })
```

- A new engine draws a blank style until `setTerrain` shows a terrain of the Tile API's catalog, or `setStyle` a style of your own. Named, it shows the one you name; unnamed, the catalog's first. The variant is the one `setTerrainVariant` asks for, else `MapEngine`'s `terrainVariant`, `TileSchema.TerrainVariant.Light` unless you pass another. Neither is read from your organization. Its camera starts at zoom 0 over `[0, 0]` until you pass `camera` or frame what it draws.
- Every request the map makes for itself (its style, tiles, sprites and glyphs) is given your client's credential and language where it goes to the Tile API, and nothing where it goes to any other host a style names. The engine's `transformRequest` rewrites a request before that, and a header it sets stands.
- Those requests are MapLibre's own: a tile asked for before the first session token lands goes out under the key alone, and MapLibre repeats a failed tile on its own schedule.
- MapLibre keeps one HTTP client for the process: each map shown sends its own client's credential to that client's Tile API, two maps whose clients share one Tile API with different credentials send the credential of the map shown last, a credential never follows a redirect to another host, and with no map shown no request carries one. An app that wants its own `OkHttpClient` under the map (a cache, a proxy, a pinned certificate) hands it to `MapView`'s `okHttpClient`, never to MapLibre.
- The labels speak the language you give the engine, or `setLabelLanguage` sets, else the one your client sends as `Accept-Language`, else the device's. No language is read from your organization.
- `MapView`'s `onReady` hands back MapLibre's `MapLibreMap` once its first style is loaded, for anything the view does not wrap. `onClick` hands you each click, with the marker it fell on, and shows that marker's label; a double tap zooms and is no click. `onCameraChange` hands you the camera each time it comes to rest, never frame by frame, as the README's one line states:

<!-- kotlin:skip Android code in a composable, which sdk-kotlin's consumer compiles in Map.kt's Selecting() -->
```kotlin
MapView(map, onClick = { tap -> picked = tap.marker }, onCameraChange = { camera = it })
```

## What a map draws

```kotlin
import com.mountaya.client.Credential
import com.mountaya.client.Mountaya
import com.mountaya.elements.MapEngine

val map = MapEngine(Mountaya(Credential.Publishable("pk_live_0a1b")))
val catalogue = map.loadLayers()
println(catalogue.terrains.map { it.slug })
map.setOverlay("snow-depth")
map.addEnrichment("avalanche-risk")
map.setLayerVisibility("avalanche-risk-fills", visible = false)
for (key in map.drawnLayerKeys()) if (key == "labels") map.setKeyVisibility(key, visible = false)
map.setAccessRestrictionsVisibility(false)
```

- Each call draws in a slot of its own: an itinerary, a collection, the itineraries or the zones of your scope, or a specification you hold, under a name of yours (`setSpecification`). The latest call for a slot draws, and one that answers after a later call answers false.
- A call is withdrawn by cancelling its coroutine, as `LaunchedEffect` does when it leaves the composition, and its slot goes back to the call it superseded.
- `setTerrain` and `setTerrainVariant` switch the base map whole, and everything the map draws is drawn again on the new one, a layer you added by hand included. A base map that does not arrive leaves the one shown.
- `loadLayers()` reads the layers catalog once, which lists the terrains, overlays and enrichments your credential draws. A map draws one classic overlay at a time (`setOverlay`) and stacks enrichments over it (`addEnrichment`). Your word on a layer, or on every layer of a concept, is kept across a base-map switch, and an itinerary's restricted stretches are hatched beside its line until `setAccessRestrictionsVisibility(false)` hides them.
- A Data API result is drawn under an id of its own, asked through your client or handed over as you hold it (`addIsochrones` and its siblings), and results of one kind accumulate until you remove or clear them. Three geometry slots draw over the rest: a preview and the emphasis of the leg a reader points at, just above the itinerary's line, and the highlight of what the reader picked, above everything (`setGeometry`).
- `addSource` and `addLayer` draw your own data. A layer's rank decides its place, never the order code added it: `LayerRank` names the contract's bands, and a band of your own sits between two of them.

Markers stand above everything the map draws, each a pin carrying a glyph of the engine's set, and the camera can be held to a pan lock and a zoom range. A command the map cannot take throws a `MapException` saying what to pass instead, and leaves the map as it was:

```kotlin
import com.mountaya.client.Credential
import com.mountaya.client.Mountaya
import com.mountaya.elements.MapEngine
import com.mountaya.elements.MapMarker
import com.mountaya.elements.ZoomLimit

val map = MapEngine(Mountaya(Credential.Publishable("pk_live_0a1b")))
map.addMarker(MapMarker("hut", listOf(6.8652, 45.9237), glyph = "hut", label = "Refuge"))
// A member left null keeps the one the marker holds, and the marker keeps its place.
map.editMarker("hut", color = "#e64980")
// [west, south, east, north]: what the map shows stays within it, and null lifts it.
map.setMaxBounds(listOf(6.7, 45.8, 7.0, 46.0))
// A limit left out is kept, and a released one goes back to the renderer's own, 0 and 25.5.
map.setZoomBounds(min = ZoomLimit.Zoom(8.0), max = ZoomLimit.Zoom(17.0))
map.setZoomBounds(max = ZoomLimit.Released)
```

## Camera, queries and events

```kotlin
import com.mountaya.client.Credential
import com.mountaya.client.Mountaya
import com.mountaya.elements.CameraFit
import com.mountaya.elements.CameraTarget
import com.mountaya.elements.MapEngine
import com.mountaya.elements.MapEvent
import com.mountaya.geo.PixelPadding
import kotlinx.coroutines.launch

val map = MapEngine(Mountaya(Credential.Publishable("pk_live_0a1b")))
// A move states the members it changes; the bearing and the pitch here are kept.
map.ease(CameraTarget(center = listOf(6.8652, 45.9237), zoom = 13.0))
map.fitBounds(listOf(6.8, 45.8, 6.95, 45.9), CameraFit(padding = PixelPadding(48.0), maxZoom = 15.0))
map.zoomIn()
// The itineraries drawn under a point of the view, in density-independent pixels, topmost first.
val point = map.project(listOf(6.8652, 45.9237))
println(map.itinerariesAt(point).map { it.properties["segment_id"] })
println(map.elevationAt(listOf(6.8652, 45.9237)))
// What a credit button lists: Mountaya first, then each source the map draws.
println(map.credits)
applicationScope.launch {
    map.events().collect { event ->
        when (event) {
            is MapEvent.FeatureClick -> println(event.features.map { it.layer })
            is MapEvent.AccessRefused -> println("${event.status} at ${event.url}")
            else -> Unit
        }
    }
}
```

- `jump`, `ease` and `fly` state only the members they change. `fitBounds` frames a box facing north, at the highest zoom that fits the canvas less its padding, and `zoomIn`, `zoomOut` and `resetNorth` step the camera, `resetNorth` turning the pitch back to 0 too.
- A point query (`featuresAt`, `poisAt`, `zonesAt`, `itinerariesAt`) answers the features the map itself drew under a point, never its base map's, each with the layer that drew it. `elevationAt` asks the Data API for the ground's elevation rather than reading the drawn terrain.
- `events()` tells, each a `MapEvent`, a click (`Click`), a long press (`LongClick`), the features a click lands on (`FeatureClick`) and those a mouse or a stylus hovers over (`FeatureHover`), a refusal of access, a `401`, `402` or `403` to one of the map's own requests (`AccessRefused`), and its end (`AccessRestored`), a failed request (`Failure`), and a change of the layers catalog (`LayersChange`, carrying the catalog held after it, null where a move of the studio scope dropped it). A refusal stands until a tile of its source loads, and the map's state reads `isAccessRequired` meanwhile, so a notice you raise on it comes down by itself.
- A `MapEvent.Failure` of a request that never left, because your client's credential could not be read for it (your session token's function threw), carries what the read threw as its `cause`. A style whose document does not load, a `200` MapLibre cannot read among them, is a `Failure` too, and the map goes back to the one it showed.
- `locate()` frames the device's position at zoom 16 at most, and throws a `MapException` naming the reason where there is no fix. It never asks the reader for location access: until your app holds `ACCESS_FINE_LOCATION`, a locate is refused as `denied`. `MapView` hands the engine `DeviceGeolocation` where you gave it no geolocation of your own, and `InertGeolocation` turns locating off.
- `credits` lists what the map credits, Mountaya first, which its credit button opens as a sheet. The button sits at the map's bottom right and MapLibre's logo, where it shows, at its bottom left, both 4 dp inside the map's safe area, so no system bar covers either on a map drawn edge to edge.

## Your organization, the watermark and the readout

A map reads its organization for one thing, the watermark. `MapView` asks for it once the map is drawn, `loadOrganization()`, through the core's `postOrganizationLookup` with your client's publishable key in the body and no credential sent, and you can ask too, on every target:

```kotlin
import com.mountaya.client.Credential
import com.mountaya.client.Mountaya
import com.mountaya.elements.MapEngine
import com.mountaya.geo.isWatermarkKeptClear
import com.mountaya.geo.watermarkClearance
import com.mountaya.geo.watermarkInset
import com.mountaya.geo.watermarkWidth

val map = MapEngine(Mountaya(Credential.Publishable("pk_live_0a1b")))
// Null where the client holds no publishable key; a read that fails throws, and the next load reads again.
val organization = map.loadOrganization()
println("${organization?.name} ${organization?.white_label} ${map.organization?.white_label}")
// Where the read stands now; collect the flow to be told each move. Only white label releases the frame.
val keepsClear = isWatermarkKeptClear(map.organizationRead.value)
// The frame's extent from the safe area's top-left corner, in dp: a view of yours starts right of it or below it.
println("Keep clear: $keepsClear, right of ${watermarkInset + watermarkWidth} or below $watermarkClearance")
```

On Android the readout is on unless you turn it off, and a long press is told to the engine's `events()` either way:

```kotlin
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import com.mountaya.client.Credential
import com.mountaya.client.Mountaya
import com.mountaya.elements.MapEngine
import com.mountaya.elements.MapView

val map = remember { MapEngine(Mountaya(Credential.Publishable("pk_live_0a1b"))) }
MapView(map, Modifier.fillMaxSize(), readout = false)
```

- The read is made once per publishable key and Map Studio API origin for as long as the process lives, and shared by every map whose client holds that key there: a read in flight is waited on, and an answer is kept, which `organization` then holds. A read that fails, or reaches the transport's own time budget, is kept by nobody: every load waiting on it throws what it threw, and the next load reads again. The read runs apart from the map that started it, so a map closed meanwhile cancels it for no other.
- A client holding no publishable key, one holding a share token or a secret key alone among them, reads nothing: `loadOrganization()` answers null and never throws, a closed map's included, since the key is checked before the map's closing, and `organizationRead` stands at `NoKey` from the map's making. A closed map whose client holds a key reads nothing more: it answers the organization it held, and throws a `MapException` of kind `Closed` where it held none.
- *The watermark.* `MapView` draws the Mountaya watermark in the top-left corner of the map's safe area: the part of the map the window's insets leave visible, the system bars and a display cutout, so a map drawn edge to edge, as an app targeting API 35 is by default and as `enableEdgeToEdge()` draws one, shows the mark below the status bar, and a map laid out clear of the insets measures it from its own corner. The insets are the window's own root insets as the system reports them, read again at each layout of the window, so a bar coming or going is followed, and no `consumeWindowInsets` or padding of your layout rewrites them. The on-screen keyboard is never among them: it comes and goes over the map as the reader types, and moves none of the SDK's own interface. The corner is the reader's top left in a layout that runs right to left too: the layer the mark and the pins stand on is laid out left to right whatever way the text runs. It is the contract's `watermark` artwork, over the map and its markers and under a marker's label and the readout: the mark is drawn above every pin and takes a press over one, and it shows as soon as the read draws it, before MapLibre has drawn its map too, above the colour MapLibre covers its view in while its style loads.
- *Its frame is published*, in `mountaya-geo`, so you lay nothing of your own over it, under the four top-level names every native Mountaya SDK publishes it under: `watermarkWidth`, 180 dp, `watermarkHeight`, 180 × 58 / 138 dp, `watermarkInset`, -4 dp, from the safe area's top-left corner on both axes, and `watermarkClearance`, the inset and the height, how far below the safe area's top the frame ends.
- While the read waits it draws no mark, for one attempt's time budget at most, 35 seconds unless your client names another: once that budget has passed with no answer it draws the mark, even while the read is retried, until an answer says white label. Once the read answers, it draws the mark unless the organization holds white label, `white_label` true; a read that fails or reaches the transport's time budget draws it, and a client holding no publishable key draws it at once. A `MapView` handed a new engine draws and reads that engine's.
- Geo's `OrganizationRead` names the five states a read stands in: `Waiting`; `Answered`, carrying `whiteLabel`; `Failed`; `TimedOut`, one attempt's budget passed with no answer while further attempts go on; and `NoKey`, a client holding no publishable key, which makes no read. `watermarkOf(read, language)` answers the mark each draws, or null, for a screen of your own. `MapEngine.organizationRead`, a `StateFlow<OrganizationRead>`, publishes where the map's own read stands, `Waiting` from the map's making, or `NoKey` for a client holding no publishable key: its `value` is the state now, a collector is told each move, every `loadOrganization()` moves it, yours and the view's alike, and a closed map leaves it where it stood. Read it to keep your own composables clear of the mark's frame until the read answers white label, as the map's controls, panels, marker labels and readout keep theirs, and read the organization itself from `organization`.
- *The rule is public.* Geo's `isWatermarkKeptClear(read)` is the rule a host follows to keep its own interface clear of the frame exactly when the SDK keeps its own clear: the stack, its panels, the readout and the marker's label each decide by it. Over `map.organizationRead.value`, or each value a collector is told, it answers `true` from the map's first draw, while the read waits too, and in every state that draws the mark, and `false` only for `Answered(whiteLabel = true)`, so a composable of yours that follows it holds the corner and gives it back as the SDK's own do. `sdk-swift` and `sdk-dart` publish it under the same name; Dart's takes the white label beside the read, since its read carries none.
- *Keep-clear.* Every part of the SDK's own interface keeps to the safe area and clear of the mark's frame from the map's first draw, while the read waits too, so nothing moves as the mark lands, and gives the corner back only once the read answers white label. A `MapControls` stack in any corner moves clear of the frame by the smallest move, so one in the top-left corner starts below it, and one in the top-right corner of a map too narrow for both stands below it too. Its panels open beside their toggles inside the safe area, and one that would reach over the frame moves below it, never to its right, offered the height under it. The label a tapped marker shows is laid at the size its words take and stands 18 dp past its pin toward the end its text runs to, on the pin's right in a layout that runs left to right and on its left in one that runs right to left, centred on the pin from top to bottom, then held inside the safe area and moved clear of the frame by the same smallest move as the readout, drawn above the mark and never over it. A marker whose point leaves the map shows no label, never one held at the map's edge without its pin, and shows it again as its point comes back. The label is written in the tokens' `tooltip-fg` on a card of `tooltip-bg`, both read under the scheme in force, its corners rounded at 4 dp. The readout is placed clear of the frame too. Where nothing inside the map clears the frame, the readout or the label opens with its top at the frame's bottom and the map's edge cuts it, and a panel opens with its top there, held to the room from there to the map's bottom: the mark is never covered. The map's edge cuts the readout and the stack, so no part of either is drawn past it; a panel opens in a popup, a window of its own that no edge cuts, so it is held inside the map instead. Keep your own composables clear the same way, and stop a sheet dragged up at the safe area's top plus `watermarkClearance`, as Trail's sheet stops.
- *The map's own frame.* `MapView` publishes on its engine where it laid the map out in its window and its safe area, and a `MapControls` stack reads both there, so a stack laid over more than the map, the map below a header of yours, keeps to the map's corner, its safe area and its frame, never to its own box. A stack whose map no view draws yet, or no more, keeps to the safe area of its own box, measured as the map measures its own, and holds the frame at its top left as the map's read holds it, by `isWatermarkKeptClear`, so nothing moves as the map appears and a white-label answer releases it. A stack driving no map, and a `PanelControl` in no stack, keep to the safe area of the space they are laid in, the stack's box or the control's window, and hold the frame at its top left as a waiting read holds it.
- *Right to left.* `MapCorner`'s names are physical corners: `TopRight` is the reader's top right in a layout that runs right to left too, so the default stack and the mark never share a corner, and every figure the SDK keeps clear by is physical.
- A press opens `https://www.mountaya.com/en/`, `/fr/` or the site's root, by the scope's language, outside the app, in the device's browser through an `ACTION_VIEW` intent in a new task, never through Compose's `LocalUriHandler`, as the credits' links do, and TalkBack reads it as `watermark.label`. No composable, engine or argument hides, removes or replaces it: white label is your agreement's, and it alone keeps the mark off. Two ways around it are outside what the SDK can tell from a real answer or its own drawing, and Mountaya's terms of use govern both: an `HttpExchange` of yours that answers the organization read itself, and drawing over the map through the `MapLibreMap` that `onReady` hands back, whose `snapshot` records the canvas without the mark, a view of the SDK's own above it.
- *Nothing else is read.* The answer decides the watermark alone, its `white_label`. The controls, the units, the words' and the labels' language, the base map and its variant, and the accent are what your code states, else the SDK's own, never your organization's embed settings or theme, so what a map renders is read off your code and never changes from afar.
- *The readout.* A long press or a secondary click opens a readout of its point, 288 dp wide, its top-left corner at the point, flipped to the left of it or above it where it would leave the map, then moved clear of the watermark's frame by the smallest move, in place of one already open: at zoom 13 and above the topmost point of interest and the zone drawn there, its level as its word alone in the level's colour, and the terrain's altitude, slope and aspect read off the elevation tiles, and below it a note to zoom in; at any zoom the band the classic overlay draws there, as it was read at the press, the overlay named in the scope's language, beside the moment the map pins, which follows the map's instant live while the card is open and is written in the device's own time zone, never a zone your app states; and the coordinates, with an action beneath them, written in the accent, that copies the latitude then the longitude to five places. It writes its band, its altitude and its slope in the SDK's default units, the metric system, a speed, degrees and Celsius, in the scope's language, the aspect in whole degrees beside its direction's word, `123° · South-East` in English, and holds no place link, no waypoint action and no street-level view. Where the platform has no zone of the name the device reports, `formatDateTime` answering null, the row that would carry a moment is left out: the band's time, the moment's row, and a zone's window, whole, where either bound it states cannot be written. Nothing stands in its place, no moment in UTC, no ISO 8601 string and no empty word.
- At zoom 13 and above the readout reads the elevation source the layers catalogue names, its TileJSON at `elevation.url` and the tiles its template fills, through your client's transport, under the credential the base map is drawn with, a publishable key carrying `tiles` or a share token, and needs no session token; an address off your client's Tile API is refused before any request. A tap closes it, and so does a camera move as it starts: the reader's gesture as it begins, and a move your app or a control asks for, `jump`, `ease`, `fly`, a fit, a locate, a zoom step or a reset of north, as it is asked. An answer for a readout since closed or replaced lands nowhere, and a tile that fails leaves it without terrain. `MapView(map, readout = false)` turns it off: nothing opens and nothing is read, and the press is still told to `events()` as a `LongClick`.
- Every rule under these is Geo's, for a screen of your own on any target: `watermarkOf` the mark's frame and link, `isWatermarkKeptClear` whether nothing may lay over that frame as the read stands, `watermarkClearance` how far below the safe area's top its frame ends, `readoutRows` a readout's rows, and `panelLayoutOf` the frame of a panel the controls open.

A composable of your own over the top of an edge-to-edge map keeps to the window's safe area and starts below `watermarkClearance`, as Trail lays its search box 8 dp under the frame:

```kotlin
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import com.mountaya.client.Credential
import com.mountaya.client.Mountaya
import com.mountaya.elements.MapEngine
import com.mountaya.elements.MapView
import com.mountaya.elements.SearchControl
import com.mountaya.geo.watermarkClearance

val map = remember { MapEngine(Mountaya(Credential.Publishable("pk_live_0a1b"))) }
Box(Modifier.fillMaxSize()) {
    MapView(map, Modifier.fillMaxSize())
    // The mark's frame ends `watermarkClearance` below the safe area's top: the box starts 8 dp under it.
    SearchControl(
        map,
        Modifier.safeDrawingPadding().padding(start = 12.dp, top = watermarkClearance.dp + 8.dp, end = 12.dp),
    )
}
```

## Controls, panels and search

- `MapControls` floats in one corner of the map, top right as the reader sees it, whichever way the text runs, unless you name another: it takes the map, a flag per control (`zoom`, `compass`, `geolocate`, `layers`, `pois`, `preferences`), the open panel and the unit preferences as state you may hoist, and your own controls in a trailing block. Each flag is a plain `Boolean` with a fixed default, which a flag you leave out takes: `zoom`, `compass`, `layers` and `preferences` are `true`, and `geolocate`, `pois` and `offersTime` are `false`, the set a new organization's embed shows. A flag you state, true or false, stands, and none is read from your organization. The stack's own preferences panel starts at `UnitPreferences(language)`, the SDK's default units in the scope's language, where you hoist none. Each control drives the map unless you hand it a handler, and `enabled = false` shuts them all. One panel is open at a time, yours included. `DownloadControl` and `DirectionsControl` drive nothing of the map's, so their `onClick` is required. A stack in any corner keeps to the map's safe area, so a map drawn edge to edge needs no padding of yours around it, and moves clear of the watermark's frame by the smallest move, so one in the top-left corner starts below it and keeps that room while the organization read waits; the safe area and the frame are the map's own, read from its engine, so a stack laid over more than the map still stands in the map's corner. A toggle opens its panel beside it, toward the inside of the map, top-aligned with it and inside the map's safe area, below the frame where it would reach over it, never to its right, and offered the height under it, or, where the safe area holds no room there, the height from the frame's bottom to the map's, as a focusable popup, so a press outside it or the back gesture closes it. The popup is a window of its own that the map's edge does not cut, so the panel is held inside the map rather than cut by it. A `PanelControl` in no stack knows of no map: it keeps its panel inside its window's safe area and clear of a frame at that safe area's top left, held as a waiting read holds it, the panel laid out at its own width. Every button is 48 dp across, Android's touch target, and every control, row, chip, clear and retry draws a ring 2 dp wide in the tokens' `focus-ring` while it holds the keyboard's focus, and none where a touch pressed it.
- A panel the stack opens lays out as the embed's, by Geo's `panelLayoutOf`: 340 dp wide, or the width its corner leaves on a map no wider than 576 dp, no taller than the map less the panel's top inset, and 16 less on that narrow map, under a title row naming it that stays while its sections scroll. The layers panel's cards stand three to a row, 98 by 77, their pictures 52 tall and 40 on the narrow map, and the preferences panel offers each option as a card, two to a row, 152 by 57. Every measure is the tokens table's `layout` group, printed as `ElementLayout`. A panel you place outside a stack scrolls within 420 dp.
- The stack hands its own layers panel what you hand it, as `LayersPanel` takes them: `offersTime = true` lists the time slider, and `thumbnail`, a function of a card's choice and slug, its picture, `MapControls(map, layers = true, offersTime = true, thumbnail = { _, slug -> pictures[slug] })`. `offersTime` is `false` unless you pass `true`.
- `LayersPanel`, `PoiPanel` and `PreferencesPanel` draw the same models as the controls' panels, wherever you place them. A layers panel lists the map studio's four sections: the base maps as picture cards, the enrichments as switches, the classic overlays as picture cards one category at a time behind a segmented switch, and the time where you offer it, a slider an hour a stop from 71 hours back to 144 ahead, whose release pins the instant the server stamps an overlay for, through the selection's `setInstant`. Offer it only where your organization's overlay time control allows it: the Tile API refuses a publishable key or a share token a stamped tile asked more than 15 minutes from now. The slider reads the clock `LocalMountayaClock` provides, the system's unless you provide another.
- Every composable takes its words and glyph sets from the scope around it, which `MountayaScope` nests, and its colours from `LocalMountayaTokens`, read under the colour scheme in force, the one a `MountayaScope` states, else the configuration's night mode: a dark scheme draws the tokens' dark values, and a value you state stands in both. `MapView` draws its markers in the accent of the same tokens, and the controls and the readout's copy action too, and no colour is read from your organization.
- Every control, panel, the stack, the search box, the profile, the two tables and the card also take `strings` of their own, words by their path (`controls.zoomIn`) that stand over the scope's for that composable and everything it draws, so one control is renamed without a scope of its own: `ZoomControl(map, strings = mapOf("controls.zoomOut" to "Moins"))`.

Every rule under the composables is Geo's, so a screen of your own reads the same words, tokens and models:

```kotlin
import com.mountaya.client.generated.RestSchema
import com.mountaya.geo.ElementsScope
import com.mountaya.geo.ElementsScopeStatement
import com.mountaya.geo.HexColor
import com.mountaya.geo.ThemeScheme
import com.mountaya.geo.ThemeToken
import com.mountaya.geo.countedText
import com.mountaya.geo.generated.ElementTokens
import com.mountaya.geo.scopeOf
import com.mountaya.geo.themeTokenValue
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive

// A scope nested in another takes every setting it does not state from it.
val french = scopeOf(ElementsScope.standard, ElementsScopeStatement(language = RestSchema.Language.Fr, locale = "fr-CH"))
val tokens = ElementTokens.standard.copy { accent = ThemeToken(light = HexColor("#e9501e")) }
val results = JsonObject(mapOf("one" to JsonPrimitive("{count} résultat"), "other" to JsonPrimitive("{count} résultats")))
println(french.word("controls.zoomIn"))
println(themeTokenValue(tokens.controlBg, ThemeScheme.Dark).hex)
println(countedText(results, 1_234, RestSchema.Language.Fr))
```

`SearchControl(map, modifier, query = query, isConfined = confined)` is a search box over the Data API's unified search, through your map's client, its text and its scope `MutableState` you may hoist:

- Once the typing pauses (150 ms) a round asks one request per branch, six by default (itineraries, places, ways, points of interest, zones, collections): list only the branches the screen shows. A round starts confined to the visible area, asks once more everywhere when that finds nothing, and asks again as the camera comes to rest while the list is open.
- A pick frames the result, or flies to its point, and draws the map's search highlight in your accent; the control takes the highlight down as it leaves the composition. `onSelect` takes a pick over; `fetch` sends the box's requests through a transport of yours, in place of your map's client; `wording`, a `SearchWording`, words a row's title and second line, your word for each wire value and your units; and `onError` is handed each branch's failure.
- A failed branch shows a line of its own while the others answer, either way: the elements' word `search.error` beside `search.retry`, never the API's message, which is English whatever the reader's language and stays on the failure for you to log.
- The list shows while the focus stands anywhere in the control, the box, its filter chips or the list, over a query that is not white space alone and that a pick has not dismissed, so focus moving from the box to a chip keeps the list there. Geo's `isSearchListShown(hasFocus, query, isDismissed)` answers it, for a list of your own drawn over a `SearchEngine`.
- Handed your own `SearchEngine` as `engine`, the box renders and drives it and never configures or closes it: your engine's configuration holds, so `targets`, `language`, `limit`, `wording`, `fetch` and `onError` are the box's own engine's alone, and where you hoist neither the text nor the scope the box shows your engine's own. `SearchControl(map, modifier, engine = search, strings = mapOf("search.resultCount" to "{count} huts"))`.
- A typing pause of your own is a `SearchPause`, `SearchPause.of(200.milliseconds)`, which answers null below zero, so no search waits one; `SearchPause.standard` is the 150 ms default.

`SearchEngine` in `mountaya-geo` is the same search for a list of your own:

```kotlin
import com.mountaya.client.Credential
import com.mountaya.client.Mountaya
import com.mountaya.client.SessionToken
import com.mountaya.client.generated.DataSchema
import com.mountaya.geo.SearchConfiguration
import com.mountaya.geo.SearchEngine
import com.mountaya.geo.SearchFetch
import com.mountaya.geo.SearchFilter
import com.mountaya.geo.dataLanguageFor
import com.mountaya.geo.pickTarget
import com.mountaya.geo.searchListState
import kotlinx.coroutines.flow.first

val mountaya = Mountaya(Credential.Publishable("pk_live_0a1b", SessionToken.Value("sess_2c3d")))
// The engine waits for the typing to pause, asks one request per branch and keeps the latest.
val search =
    SearchEngine(
        applicationScope,
        SearchConfiguration(
            fetch = SearchFetch { input -> mountaya.data.search(input) },
            language = dataLanguageFor("fr-CH"),
            targets = listOf(DataSchema.SearchTarget.Pois, DataSchema.SearchTarget.Places),
        ),
    )
search.setQuery("refuge")
val settled = search.state.first { it.isSettled }
search.close()
// What a list shows under a filter, and what picking a row does to a map.
for (row in searchListState(settled, SearchFilter.Places).rows) {
    println("${row.title}: ${if (pickTarget(row.payload).mark == null) "unmarked" else "marked"}")
}
```

- A `SearchEngine` starts unconfined, asking everywhere, where the box's own starts confined to its map: a list of your own over a map hands it `isConfined = true` and states the map's camera as it rests, `setCamera`. Hand the box an engine you built with its defaults and the box asks everywhere too.
- `map.setSearchHighlight(pickTarget(row.payload).mark, accent)` marks a pick on the map as the box does. Hand it your tokens' accent under the scheme in force, `themeTokenValue(LocalMountayaTokens.current.accent, themeSchemeInForce())`: left out, the accent is the standard light one, whatever tokens you restyled and whatever scheme is in force.

## Elevation profile, tables and a place's card

An element handed an itinerary's id reads it through `ItineraryResourceEngine`, over a cache you make once per client, over a scope of yours its reads run in, and hand to every element, so two elements over one itinerary read it once. The cache reads through your client, and the elements never call the network themselves:

```kotlin
import com.mountaya.client.Credential
import com.mountaya.client.Mountaya
import com.mountaya.geo.ItineraryResource
import com.mountaya.geo.ItineraryResourceCache
import com.mountaya.geo.ItineraryResourceEngine
import kotlinx.coroutines.flow.first

val client = Mountaya(Credential.Publishable("pk_live_0a1b"))
// One cache per client: every element reading through it shares its reads.
val itineraries =
    ItineraryResourceCache(applicationScope) { id, surface ->
        client.studio.itineraries.getItinerary(id) { if (surface != null) this.surface = surface }.data
    }
// An element handed an id shows every projection at once, once its answer lands.
val profile = ItineraryResourceEngine(itineraries, itineraryId = "itn_4e5f")
val resource = profile.state.first { it is ItineraryResource.Resolved }
if (resource is ItineraryResource.Resolved) {
    println("${resource.itinerary.legs.map { it.name }} ${resource.itinerary.waypoints.mapNotNull { it.name }}")
}
// Once your app has saved the itinerary, every element over it reads it again.
itineraries.invalidate("itn_4e5f")
// An engine you let go of is closed, as a composable's `DisposableEffect` closes it.
profile.close()
```

The elements are composables over that cache. `ItineraryProfile` is the stat strip and the elevation curve with its places pinned on it, and, as the `ProfilePart`s you ask add, the scales, a band strip, a chip per leg, the card at the cursor and a navigator over the window shown. After the cache and the modifier its parameters run `surface`, `legs`, then `map`, so name every argument after the modifier:

```kotlin
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import com.mountaya.client.Credential
import com.mountaya.client.Mountaya
import com.mountaya.elements.ItineraryProfile
import com.mountaya.elements.ItinerarySegmentTable
import com.mountaya.elements.MapEngine
import com.mountaya.elements.MapView
import com.mountaya.elements.ProfilePart
import com.mountaya.geo.ItineraryResourceCache

val mountaya = remember { Mountaya(Credential.Publishable("pk_live_0a1b")) }
val map = remember { MapEngine(mountaya) }
val itineraries =
    remember {
        ItineraryResourceCache(applicationScope) { id, surface ->
            mountaya.studio.itineraries.getItinerary(id) { if (surface != null) this.surface = surface }.data
        }
    }
Column {
    MapView(map, Modifier.fillMaxWidth().height(320.dp))
    ItineraryProfile(
        "itn_4e5f",
        itineraries,
        Modifier.fillMaxWidth().height(220.dp),
        map = map,
        parts = setOf(ProfilePart.Tooltip, ProfilePart.DistanceAxis),
        // A leg's chip is a button where you listen, handed the leg's id; it writes nothing to the map.
        onSegmentClick = { legId -> println(legId) },
    )
    ItinerarySegmentTable(itineraryId = "itn_4e5f", cache = itineraries, map = map, strings = mapOf("table.title" to "Stages"))
}
```

- `ItinerarySegmentTable` states a row per leg, `ItineraryWaypointTable` a row per pass with a chip per service, and `WaypointCard(place, formatCutoffAt = writeCutoff, photo = { photo -> BasicText(photo.caption ?: photo.url) })` one place: after `place` come `modifier` and `units`, so its other arguments are named too.
- Each element also reads through an `ItineraryResourceEngine` of yours, handed in place of the id and the cache, `ItineraryProfile(engine, Modifier.height(220.dp), map = map)`, which it reads and never closes, the itinerary chosen by your engine's `configure`. Every element takes `strings` of its own, its words by their path.
- Compose's foundation loads no image, so each photo on a `WaypointCard` is drawn by the composable you hand as `photo`, your own image loader's, and is linked where you hand none.
- A link on a `WaypointCard`, a phone, an email, a web address or a photo's, opens through Compose's `LocalUriHandler`, the browser or the app the device opens it in. Provide your own around the card to take every link over: `CompositionLocalProvider(LocalUriHandler provides yourHandler) { WaypointCard(place) }`.
- A scrub over the profile, or a row pointed at, pins a marker on the `map` you hand it and lights the leg. Elements over one map pin under ids of their own and take down only what they wrote, as they leave the composition. `onHover` takes those links over, and `enabled = false` draws an element and drives nothing. A window and a choice of services are `MutableState` you may hoist.
- A cut-off, and a place's `date` field, are written only by your `formatCutoffAt`, in the time zone the device keeps. Without it none is shown. Write it with `formatDateTime` in the device's zone, and where the platform knows no zone of that name, `formatDateTime` answering null, hand none, as Trail's `cutoffWriter` hands none: never a writer that answers the instant in UTC, as `Instant.toString()` writes it, or an empty word.
- A read that fails is handed to `onError` once, and the element draws its empty state.
- Call `invalidate` on the cache once your app has saved or published the itinerary, so every element over it reads it again.

The writer the README declares in common code writes each cut-off as Trail's `cutoffWriter` does, its date medium and its time of day short, and is null where the platform knows no zone of the name, so no cut-off is written:

```kotlin
import com.mountaya.geo.DateLength
import com.mountaya.geo.TimeLength
import com.mountaya.geo.formatDateTime
import kotlin.time.Instant

/**
 * cutoffWriter answers how a cut-off is written for a reader of [language], its date and its time of
 * day in [zone], or null where the platform knows no zone of that name, so no cut-off is written.
 */
fun cutoffWriter(
    language: String,
    zone: String,
): ((Instant) -> String)? {
    // Whether the platform knows a zone does not hang on the instant, so one reading answers for every cut-off.
    formatDateTime(Instant.fromEpochSeconds(0), language, zone) ?: return null
    return { cutoff ->
        checkNotNull(formatDateTime(cutoff, language, zone, DateLength.Medium, TimeLength.Short)) {
            "The platform knew the zone $zone when the writer was made."
        }
    }
}
```

On Android, hand it the scope's locale and the device's zone, `val writeCutoff = remember(locale, zone) { cutoffWriter(locale, zone) }` over `LocalMountayaScope.current.locale` and `TimeZone.getDefault().id`, then `formatCutoffAt = writeCutoff` to the waypoint table and the card.

Every figure the elements draw is a rule of `mountaya-geo`'s, so a screen of your own states the same rows and bands:

```kotlin
import com.mountaya.client.Credential
import com.mountaya.client.Mountaya
import com.mountaya.geo.ResolvedItinerary
import com.mountaya.geo.UnitPreferences
import com.mountaya.geo.buildElevationSeries
import com.mountaya.geo.formatAltitudeRange
import com.mountaya.geo.formatDistance
import com.mountaya.geo.itinerarySegmentRows

val client = Mountaya(Credential.Publishable("pk_live_0a1b"))
val itinerary = client.studio.itineraries.getItinerary("itn_4e5f").data
// The projections every data element reads, and the rows a segment table states.
val resolved = ResolvedItinerary(itinerary)
val series = buildElevationSeries(resolved.geometry)
val units = UnitPreferences("fr")
for (row in itinerarySegmentRows(series, resolved.legs)) {
    val band = formatAltitudeRange(row.metrics.altitudeMin, row.metrics.altitudeMax, units)
    println("${row.name}: ${formatDistance(row.metrics.sectionDistance, units)}, $band")
}
client.close()
```

## Navigation

`DeviceNavigationEngine(scope, route, location, voice)` follows a route on an Android phone, tablet, watch or car, and runs on your scope, `viewModelScope` or `lifecycleScope`, whose main thread is the one it is driven from. Its route source is your own function over your own client, typically one Data API `directions` request whose steps `readDirectionsSteps` reads into a `NavigationRoute`; the engine calls nothing itself. `start` asks for the first route, and `state`, a `StateFlow`, reports its `status` (`Idle`, `Routing`, `Navigating`, `OffRoute`, `Rerouting`, `Arrived`, `Failed`), the route followed, the progress and why the last route request failed.

- The engine never asks for a new route on its own. A traveller past 50 m from the route reads `OffRoute`, and `reroute` is the one way to ask for the next route.
- An instruction is a key and its arguments, and the sentence is yours: `SpeechNavigationVoice(context, language) { instruction -> ... }` speaks what your function answers in that language, or in the `fallbackLanguage` you name where the device holds no voice for it, through the platform's text-to-speech, once per maneuver, while the traveller is on the route, taking the audio focus while it does, and is yours to `close()`. Its `onError` is handed a `SpeechException` whose `kind` says which: `EngineUnavailable`, once, where the device's speech engine fails to start, and `AudioRefused` each time the platform refuses a sentence the audio focus, the sentence said anyway. `prepare()`, a `suspend fun`, returns once the platform has said whether the engine started, after any `EngineUnavailable` reached `onError`, so a voice made up front and prepared in your scope learns it before the first maneuver. `InertNavigationVoice`, the default, says nothing.
- `DeviceLocationSource(context, rate, backgroundUpdates, onError)` reads the device's satellite position while your app holds `ACCESS_FINE_LOCATION`, and never asks for it, at the `LocationRate` you choose: `LocationRate.Navigation`, every fix the platform reads for a navigation, a fix a second, by default, or `LocationRate.Walking`, a fix every two seconds once the device moved 5 m, which still says a prompt on time at a walker's pace. Its `standing` says where your app stands on location access, and you call its `recheckPermission()` from the result of your own permission request. Its `onError` is handed a `LocationException` whose `kind` says which: `NoProvider`, `PermissionRevoked`, `ProviderDisabled`, `PlatformFailed` (the platform's failure as its `cause`) and `BackgroundUndeclared`.
- `ReplayLocationSource` walks each route at a speed you name, on your scope's time, for a demo or a test, which hands it `testScheduler.timeSource`, reading each position off the measure the route holds, as `positionAtMeters(route, meters)` reads one for a source of your own. `FlowLocationSource` states the positions of a `Flow` of yours. `InertLocationSource`, the default, states nothing, and you hand each position to `setPosition`.
- A source or a voice given no `onError` drops each failure, never throws it, and logs it once with `Log.w` where your app is debuggable. The kinds are open, as the Dart and Swift SDKs name them, so a `when` over one keeps an `else`:

```kotlin
import com.mountaya.navigation.LocationException
import com.mountaya.navigation.SpeechException

// What a device source's or a voice's `onError` is handed, read by its kind.
fun advice(failure: Throwable): String =
    when {
        failure is LocationException && failure.kind == LocationException.Kind.PermissionRevoked -> "Ask for location again"
        failure is LocationException && failure.kind == LocationException.Kind.ProviderDisabled -> "Turn location on"
        failure is SpeechException && failure.kind == SpeechException.Kind.EngineUnavailable -> "No voice on this device"
        else -> failure.message.orEmpty()
    }
println(advice(IllegalStateException("Unknown")))
```

- Your manifest declares `ACCESS_COARSE_LOCATION` beside `ACCESS_FINE_LOCATION`, since Android 12 asks for the two together and lets the reader grant either; no module declares a location permission, and a position is read under the fine one alone. Speech needs nothing there: `mountaya-navigation`'s manifest declares the `TTS_SERVICE` query, which the build merges into your app's.
- Background location and the foreground service a navigation with the screen off runs in are your app's, with the permissions its review needs. `backgroundUpdates = true` keeps reading with the screen off where your merged manifest declares `ACCESS_BACKGROUND_LOCATION` or a foreground service of type `location`, which your app runs; where it declares neither, the source tells `onError` `BackgroundUndeclared` as it starts and reads while your app is in use.
- A saved itinerary is followed over all its segments at once: `readItineraryRoute(itinerary.segments, itinerary.waypoints)` joins them, in chain order, into the one `NavigationRoute` your route source answers, each arrival but the last said as a waypoint passed, with two copy keys of its own, `NavigationInstructionKey.Waypoint` and `NavigationInstructionKey.WaypointPlain`.
- No navigation library is underneath, and your build declares nothing for one: each maneuver is said where Geo's progress finds it due, at the same metre as in the other SDKs.
- On the jvm and in a Kotlin Multiplatform app's shared code, `RouteFollowingEngine` in `mountaya-geo` is the same navigation over the same route source, with the positions you hand it. Code against the `NavigationEngine` interface, which all three engines implement.

## Tests with no renderer and no device

- `ScriptedMapSurface` draws a map nowhere: it answers what a renderer would, records each move and fit, and plays clicks, hovers, failed requests and loaded tiles, which the engine tells as `MapView`'s renderer has it tell them.
- `ScriptedNavigationEngine` is the engine in a test, which answers each route request itself and reports exactly what `DeviceNavigationEngine` reports: the geo layer's snippet above drives one.
- `InertGeolocation`, `InertLocationSource` and `InertNavigationVoice` stand in for the device, and every wait runs on the caller's coroutine time, so a test under `runTest` spends none of its own once it hands the client its test dispatcher and a `ReplayLocationSource` its `testScheduler.timeSource`. The client's own seam, `HttpExchange`, is in `references/client.md`.

## Traps to avoid

- Expecting `MapView`, the controls or the navigation engine on iOS or the jvm. They are Android's: iOS takes them from the Swift SDK, and the jvm draws with its own toolkit over `MapEngine`.
- Declaring MapLibre in the app's build. `mountaya-elements` brings it, and a second declaration becomes your migration on its next release.
- Building a `MapEngine` with no base map and reading the blank map as a credential problem. Call `setTerrain()` or name a style.
- Trying to hide the Mountaya watermark: a composable laid over the top-left corner of the map's safe area, a `Modifier.clip` or an offset that pushes the corner out of view, a snapshot of the map shown in its place, an `HttpExchange` of yours answering the organization read, or a drawing over the map through the `MapLibreMap` of `onReady`. No argument turns it off, by design: white label is your organization's agreement, and it alone keeps the mark off, and Mountaya's terms of use govern the two ways around it the SDK cannot tell apart, your own answer to the read and your own drawing over the map. The mark opens its link through the device's own `ACTION_VIEW` intent, so a `LocalUriHandler` of yours never receives it.
- Laying a search box or a toolbar at the top of an edge-to-edge map and covering the mark, or hard-coding how far down the mark reaches. The mark stands below the status bar and any cutout, its frame ending `watermarkClearance` below the safe area's top: start your composable below it, inside `safeDrawingPadding()`, as Trail starts its search box at `watermarkClearance.dp + 8.dp`.
- Measuring your composable's top from insets your layout consumed above the map. The mark's corner is the window's own safe area, which no `consumeWindowInsets` rewrites: lay your composable inside `safeDrawingPadding()` with nothing consumed above it, as the snippet under the readout does.
- Expecting the mark to wait for the organization read as long as the read takes. It waits one attempt's time budget, 35 seconds unless your client names another, then is drawn while the read is retried, `OrganizationRead.TimedOut`, and only a later answer of white label takes it off.
- Moving the mark to the top right in a layout that runs right to left, or reading `MapCorner.TopRight` as the reader's leading corner. The mark stands at the reader's top left whichever way the text runs, and `MapCorner`'s names are physical corners.
- Catching an exception from `loadOrganization()` to learn that a map holds no publishable key. It answers null and never throws, a closed map's included, and `organizationRead` stands at `OrganizationRead.NoKey`.
- Expecting a map to follow your organization's embed settings or theme: its controls, its units, its language, its base map or its accent. A map reads `white_label` alone. Each `MapControls` flag takes its fixed default where you leave it out, the zoom, the compass, the layers toggle and the preferences toggle on and the rest off, so state `false` for each control you mean to keep off and `true` for each you mean to add.
- Reading the mark on a white-label organization's map as a defect of the map. Its read failed: the lookup answers `404` for a key carrying neither `publishing` nor `studio-embedded`, a revoked key and a canceled organization's alike, and a failed read draws the mark. Give the map a key carrying `publishing`.
- Calling `postOrganizationLookup` yourself to learn whether the map draws the mark. `loadOrganization()` is the same read, shared with every map of the key and origin, and a second read of your own spends a request the map has already made.
- Decoding an elevation tile premultiplied, as `BitmapFactory` does by default, which changes every pixel that is not fully opaque. Set `inPremultiplied = false`, so a pixel's channels are the ones its encoding wrote.
- Expecting two maps whose clients share one Tile API to send different credentials. MapLibre keeps one HTTP client for the process, so on one Tile API the map shown last decides; maps on different Tile APIs each send their own.
- Making an `ItineraryResourceCache` per element, or per recomposition. Make one per client, or every element reads the itinerary again.
- Leaving out `formatCutoffAt` and expecting cut-offs.
- Writing a moment in UTC, as `Instant.toString()` writes it, or as an empty word where the platform knows no zone of the device's name. Hand no cut-off writer there and leave the line out, as the readout and Trail do.
- Writing a cut-off with a `java.text` or `java.time` formatter of your own. A French reader then reads `1 janv.` where `formatDateTime` writes `1er janv.`, and a date that may break across two lines: write it with `formatDateTime`, as `cutoffWriter` does.
- Waiting for the engine to reroute by itself. It reports `OffRoute`, and your app calls `reroute`.
- Writing the spoken sentences in the SDK's place. An instruction is a key and its arguments, and the words are your app's, in the user's language.
- Expecting the SDK to ask for location access, or to keep navigating with the screen off. Both are your app's.
- Adding search branches, overlays or enrichments the user did not ask for. Each one is Data API or Tile API usage on every keystroke, pan or zoom.
- Building a `SearchEngine` with its defaults for a list or a box over a map and expecting the box's confinement. A `SearchEngine` starts unconfined, where `SearchControl`'s own engine starts confined to its map: pass `isConfined = true`.
- Calling `setSearchHighlight` with no accent and expecting your tokens or your dark scheme. Its default is the standard light accent: hand the accent your tokens read under the scheme in force.
- Passing `map`, `parts` or `formatCutoffAt` positionally. The profile and the two tables take `surface` after the modifier, the profile and the segment table `legs` too, before `map`, and `WaypointCard` takes `modifier` and `units` before `formatCutoffAt`: name every argument after the modifier.
