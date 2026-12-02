# mountaya_geo, mountaya_elements_flutter and mountaya_navigation_flutter

Read this before computing with the geo layer, showing a map, an elevation profile or a table, or navigating. Class names, parameters and behaviour are a snapshot of version `0.2.0` taken 2026-12. Every snippet here is one of the README's, or holds to it, and the SDK's own gate compiles each but the one marked skipped, which says why: verify there, at https://github.com/mountaya/sdk-dart.

## Contents

1. [Packages, platforms and keys](#packages-platforms-and-keys)
2. [The geo layer](#the-geo-layer)
3. [A map](#a-map)
4. [What a map draws](#what-a-map-draws)
5. [Camera, queries and events](#camera-queries-and-events)
6. [Your organization, the watermark and the readout](#your-organization-the-watermark-and-the-readout)
7. [Controls, panels and search](#controls-panels-and-search)
8. [Elevation profile, tables and a place's card](#elevation-profile-tables-and-a-places-card)
9. [The device's time zone](#the-devices-time-zone)
10. [Navigation](#navigation)
11. [Tests with no renderer and no device](#tests-with-no-renderer-and-no-device)
12. [Traps to avoid](#traps-to-avoid)

## Packages, platforms and keys

| Package | Flutter on Android | Flutter on iOS | Dart VM: a server, a command-line tool | Native side |
| --- | --- | --- | --- | --- |
| `mountaya_geo` | Everything | Everything | Everything | None |
| `mountaya_elements_flutter` | `MapEngine`, and `MapView` and every widget over it | The same | No | The device's geolocation and time zone, opening a link, and MapLibre's request hook |
| `mountaya_navigation_flutter` | `DeviceNavigationEngine`, the location sources and the voices | The same | No | The device's location and the platform's speech |

- The widgets are Flutter's own `widgets` library: none reads a Material or Cupertino theme, so they sit in either kind of app and take their looks from the scope's tokens.
- `MapEngine` names no Flutter or MapLibre type, so it runs and is tested on Flutter's host runner. `MapView` draws it over MapLibre Native through `maplibre_gl`.
- Navigation is a package of its own: a navigation app with no map resolves no `maplibre_gl`, and a map with no navigation links no speech engine. Its engine is Dart over Geo's machine, and its native side reads the device and decides nothing.
- An app declares `maplibre_gl` itself only to reach the `MapLibreMapController` that `MapView`'s `onReady` hands back, and then within the package's range, `^0.28.0` at `0.2.0`. It sets none of `maplibre_gl`'s HTTP settings, which would take the request hook off.
- On iOS each plugin is a Swift package, which Flutter builds by default, and a CocoaPods pod for an app that turned Swift Package Manager off.
- Keys: search, routing and every Data API result drawn on a map go through the Data API, under a session token, and the map's catalogue, base map and content come from the Tile API. The data elements read an itinerary through your cache, which calls `getItinerary` on the Map Studio API. Each method's documentation names the scope its key needs, and the `mountaya-auth` skill says what each scope reaches.

## The geo layer

```dart
import 'package:mountaya_geo/mountaya_geo.dart';

// A rule is a function over the wire's own values: a position is [longitude, latitude].
final line = [
  [6.8652, 45.9237],
  [6.8752, 45.9287],
  [6.9271, 45.9682],
];
final meters = routeLengthMeters(line);

// A value is written for its reader, in their language and their units, never the device's.
const units = UnitPreferences(language: 'fr-FR');
print('${formatDistance(meters, units)} ${formatLngLat(line[0])}');

// A time of day is the locale's own, on its own clock, in the zone you name: 오후 1:00 in Korean.
final arrival = DateTime.utc(2026, 3, 14);
print(
  formatDateTime(
    arrival,
    'ko-KR',
    'Pacific/Auckland',
    timeLength: TimeLength.short,
  ),
);
```

- Every rule is a function at its package's top level, named as the other SDKs name it, and answers the numbers and words they answer for the same input: the contract's fixtures prove each one.
- A position that names no place is answered, never thrown on: a distance is `NaN`, a printed position `null`.
- The language is always yours to pass. Numbers, dates and times of day are written through `package:intl` in the locale you name, never `Intl.defaultLocale`. `formatDateTime(instant, locale, timeZone, dateLength:, timeLength:)` writes an instant's date at a `DateLength`, its time of day at a `TimeLength`, or both, joined as the locale joins them, on the locale's own 12- or 24-hour clock whatever the device is set to, in the IANA zone you name, and the long date where you name no length; a zone the tz data holds none of answers `null`.
- A date in French, whatever its region, is set in French typography, which `package:intl` leaves undone: the first of a month beside a month written as a word is `1er`, the first in the zone you name (`1er janvier 2027`, `vendredi 1er janvier 2027`), a date in digits keeps its number (`01/01/2027`), and every space inside the date, the one joining it to a time of day among them, is a no-break space, so it never breaks across two lines. The readout card and the time slider write their dates the same way. Every other language reads as `package:intl` writes it.
- The zones are `package:timezone`'s full set, loaded on first use: an app with a UI calls `prepareFormatDateTime()` once its first frame is drawn, which decodes them on another isolate, and the elements do it for you.
- An engine has one shape, `Engine`: its `state`, read synchronously, `subscribe()`, a broadcast `Stream` told every change in order, and `close()`, called by whoever made it. A broadcast stream hands a late listener nothing, so a widget reads `asValueListenable()` through a `ValueListenableBuilder`, or a `StreamBuilder` given `initialData: engine.state`, each made once where the engine is made, never inside `build`.
- The elements' words, colours, glyphs and paint are the contract's tables, as values you restyle on a copy: `WordBundle.elements` folded under your own words by `resolveBundle`, `ElementTokens.standard.copyWith(...)`, `GlyphSet.marker` and `GlyphSet.control` read by `parseGlyph` and painted as `glyphPaint` answers, a licensed set of your own built with `GlyphSet.of` and chained with `GlyphSet.chaining`, `MapPaint.standard.copyWith(...)` and `poiStyleOf`. The README's geo layer section shows each.
- A template the elements hand several values takes each by its placeholder's name, `filledTextByName('{min} to {max}', {'min': '3', 'max': '8'})`, wherever a language's words put it; a placeholder no value names is written as it stands.

The terrain under a point is read off the elevation tiles by rules you can call yourself, as the map's readout reads it. `elevationTilesAt` names the tiles a point needs at the source's deepest zoom, its TileJSON's `maxzoom`, on tiles of the catalogue's `elevation.tile_size`, and `terrainFromElevationTiles` reads the height at the point and one ten-thousandth of a degree to its north, south, east and west, each the bilinear mix of the four pixel centres around it, and the slope and the aspect over the four neighbours. The tiles are the Tile API's `getElevationTile`, and its TileJSON, `getElevationTileJson`, states the `encoding`, the `maxzoom` and the template, both printed as `TileTemplates` addresses. Decoding a tile's image into pixels is the platform's own codec's, `dart:ui`'s `instantiateImageCodec` and `toByteData(format: ui.ImageByteFormat.rawStraightRgba)`, which the rules never call: they start from the RGBA bytes, four a pixel, row by row from the north. A tile not at hand reads no terrain, `null`:

```dart
import 'dart:typed_data';

import 'package:mountaya_geo/mountaya_geo.dart';

// The tiles the terrain at a point is read off, at the source's deepest zoom, by their place.
const source = ElevationSource(
  encoding: ElevationEncoding.mapbox,
  tileSize: 512,
  zoom: 15,
);
final here = [6.8652, 45.9237];
// Each tile's RGBA bytes, as dart:ui's codec writes a decoded image; zeros stand in for them here.
final tiles = {
  for (final tile in elevationTilesAt(here, source))
    tile: Uint8List(source.tileSize * source.tileSize * 4),
};
final terrain = terrainFromElevationTiles(here, source, tiles);
final aspect = terrain?.aspect;
print('${terrain?.elevation} m, facing ${aspect == null ? '' : aspectCardinal(aspect)?.id}');

// One pixel's height, a humidity in a French reader's pattern, and a snowfall in inches.
print(decodeElevation(const [1, 134, 160], encoding: ElevationEncoding.mapbox));
print(formatHumidity(54.6, const UnitPreferences(language: 'fr')));
print(
  formatSnowfall(
    35,
    const UnitPreferences(language: 'en', length: UnitLength.imperial),
  ),
);
```

- `decodeElevation(pixel, encoding:)` reads a pixel's red, green and blue as the source's TileJSON names its `encoding`, `ElevationEncoding.mapbox` where it names none, -10000 + (R × 65536 + G × 256 + B) × 0.1 meters, or `ElevationEncoding.terrarium`, R × 256 + G + B / 256 - 32768 meters; an encoding it does not name reads no height. `ElevationEncoding` is an open vocabulary, as a wire enum is.
- `aspectCardinal(degrees)` names the eighth of the compass a bearing falls in, an `AspectCardinal` from `north` to `northWest` whose `id` is the contract's `N` to `NW`, a bearing on the edge between two naming the one clockwise of it and one of no finite number naming none.
- `formatHumidity(percent, units)` writes a whole percent in the language's pattern, `55 %` in French, and `formatSnowfall(centimeters, units)` a snowfall or a depth of snow, whole centimeters in the metric system and inches to one decimal in the imperial, `13.8 in`.

## A map

Your `State` owns the map's engine, `MapEngine(mountaya)`, over the app's one client, whose credential and language the map's own requests carry: it makes it, hands it to `MapView(engine:)`, and closes it in `dispose`, since Dart has no deinitializer and the view never closes an engine it was handed:

<!-- dart:skip a State class, which no function body can declare; the README's consumer app owns its engine the same way -->
```dart
import 'dart:async';

import 'package:flutter/widgets.dart';
import 'package:mountaya_client/mountaya_client.dart';
import 'package:mountaya_elements_flutter/mountaya_elements_flutter.dart';

class TrailMap extends StatefulWidget {
  const TrailMap({super.key, required this.mountaya});

  final Mountaya mountaya;

  @override
  State<TrailMap> createState() => _TrailMapState();
}

class _TrailMapState extends State<TrailMap> {
  late final MapEngine map = MapEngine(widget.mountaya);

  @override
  void initState() {
    super.initState();
    unawaited(map.setTerrain());
  }

  @override
  void dispose() {
    map.close();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => MapView(engine: map);
}
```

Every command has its effect before it returns, and the engine draws by id:

```dart
import 'package:mountaya_client/mountaya_client.dart';
import 'package:mountaya_client/tile_schema.dart' as tile_schema;
import 'package:mountaya_elements_flutter/mountaya_elements_flutter.dart';
import 'package:mountaya_geo/mountaya_geo.dart';

final mountaya = Mountaya(
  credential: .publishable(key: 'pk_live_0a1b'),
  language: 'fr',
);
final map = MapEngine(mountaya);
await map.setTerrain();
// An itinerary by id, the camera framing it once it is drawn; a later call takes its place.
await map.setItinerary(
  'itn_4e5f',
  fit: const CameraFit(padding: PixelPadding.all(48)),
);
// The zones of your credential's scope, each layer at the rank its source layer declares.
await map.setZones(shown: true);

map.addSource(
  MapSource.geoJson(id: 'trail', data: GeoJsonFeatureCollection(const [])),
);
map.addLayer(
  MapLayer(
    id: 'trail',
    type: tile_schema.TileLayerType.line,
    source: 'trail',
    rank: LayerRank.poi.rank + 2,
    paint: const {'line-color': '#e64980', 'line-width': 4},
  ),
);
// A member the patch states replaces the one held, null included; one it leaves out is kept.
map.editLayer(
  'trail',
  paint: MapPatch.of({'line-color': '#228be6', 'line-width': null}),
);
final drawn = [for (final layer in map.state.layers) layer.id];
map.close();
await mountaya.close();
```

- A new engine draws a blank style until `setTerrain()` shows a terrain, or `setStyle` a style of your own. Named, it shows the one you name; unnamed, the first of the Tile API's catalogue. The variant is the one `setTerrainVariant` asks for, else `MapEngine(terrainVariant:)`, `TerrainVariant.light` unless you pass another. Neither is read from your organization. Its camera starts at zoom 0 over `[0, 0]` until you pass `camera:` or frame what it draws.
- A `MapEngine` refuses a client whose session token is a function, or whose credential is a secret key, with a `ConfigurationException` where you make it: the map hands its request hook headers as values set between requests, and a secret key authenticates no route a map fetches. A session token as a value or the session engine is taken, and so is a share token.
- Every request the map makes for itself, for its style, its tiles, its sprites and its glyphs, is given your client's credential, its language and `X-Mountaya-Client` where it goes to the Tile API, and nothing where it goes to any other host a style names, a redirect included. MapLibre's own request hook does it, held by the package's native side while a map shows. Your own headers go in `requestRules:`, each a `MapRequestRule` of a pattern and the headers a request whose address it finds is given, applied after the client's, so a header you set stands.
- Those requests are MapLibre's own, as the contract states for every SDK: a tile asked for before the first session token lands goes out under the key alone, MapLibre repeats a failed tile on its own schedule, and no `onResponse` hears of it.
- Every map you show holds the hook with its own rules, and a request takes those of the map shown last among the maps whose rules find its address: two maps on two origins each send their own credential, and two maps on one origin the credential of the one shown last. On Android, an `OkHttpClient` of your own, with its proxy, its pinning or its cache, is handed to the plugin before the first map shows, `MountayaElementsPlugin.okHttpClient`; on iOS, set those on MapLibre's own `MLNNetworkConfiguration`.
- The labels speak the `Language` you give the engine as `labelLanguage:` or `setLabelLanguage`, which `MapState.labelLanguage` holds, else the one your client sends, else the language the device's reader prefers first, and English where the tiles carry none of those. The device's language labels the map and nothing else, and no language is read from your organization.
- `MapView`'s `onReady` hands back `maplibre_gl`'s `MapLibreMapController` once the engine's first style is drawn. `onTap` hands you each tap, the place and the marker it fell on, and shows that marker's label; `onCameraChanged` hands you the camera each time it comes to rest, never frame by frame:

```dart
import 'package:mountaya_client/mountaya_client.dart';
import 'package:mountaya_elements_flutter/mountaya_elements_flutter.dart';
import 'package:mountaya_geo/mountaya_geo.dart';

final map = MapEngine(Mountaya(credential: .publishable(key: 'pk_live_0a1b')));
String? picked;
CameraPose? resting;
final view = MapView(
  engine: map,
  onTap: (tap) => picked = tap.marker,
  onCameraChanged: (camera) => resting = camera,
);
```

## What a map draws

```dart
import 'package:mountaya_client/mountaya_client.dart';
import 'package:mountaya_elements_flutter/mountaya_elements_flutter.dart';

final map = MapEngine(Mountaya(credential: .publishable(key: 'pk_live_0a1b')));
final catalogue = await map.loadLayers();
final terrains = [for (final terrain in catalogue.terrains) terrain.slug];
await map.setOverlay('snow-depth');
await map.addEnrichment('avalanche-risk');
await map.setInstant(DateTime.utc(2026, 3, 14, 9));
map.setLayerVisibility('avalanche-risk-fills', visible: false);
for (final key in map.drawnLayerKeys()) {
  if (key == 'labels') map.setKeyVisibility(key, visible: false);
}
map.setAccessRestrictionsVisibility(visible: false);
```

- Each call draws in a slot of its own: an itinerary, a collection, the itineraries or the zones of your scope, or a specification you hold, under a name of yours (`setSpecification(specification, name)`). The latest call for a slot draws, and one that answers after a later call answers `false`.
- A call is withdrawn by the `AbortSignal` you pass as `signal:`, and its slot goes back to the call it superseded.
- `setTerrain` and `setTerrainVariant` switch the base map whole, and everything the map draws is drawn again on the new one, a layer you added by hand included. A base map whose style request fails, or does not arrive within thirty seconds, gives the map back the one shown.
- `loadLayers()` reads the layers catalogue once, which lists the terrains, overlays and enrichments your credential draws. A map draws one classic overlay at a time (`setOverlay`) and stacks enrichments over it (`addEnrichment`). A classic overlay the server stamps, a forecast, is drawn for the instant you pin with `setInstant`, which `instant` and `state.instant` read back, and for the present with none pinned. Your word on a layer, or on every layer of a concept, is kept across a base-map switch, and an itinerary's restricted stretches are hatched beside its line until `setAccessRestrictionsVisibility(visible: false)` hides them.
- A Data API result is drawn under an id of its own, asked through your client from its input, `addIsochrones(input)`, or handed over as you already hold it, `addIsochronesResult(result)`, each kind with both, and results of one kind accumulate until you remove or clear them. Three geometry slots draw over the rest: a preview and the emphasis of the leg a reader points at, just above the itinerary's line, and the highlight of what the reader picked, above everything (`setGeometry(geometry, GeometrySlot.highlight)`).
- `addSource` and `addLayer` draw your own data. A layer's rank decides its place, never the order code added it: `LayerRank` names the contract's bands, and a band of your own sits between two of them.

Markers stand above everything the map draws, each a pin carrying a glyph of the engine's set, and the camera can be held to a pan lock and a zoom range. A command the map cannot take throws a `MapException` whose `kind`, an open `MapExceptionKind`, says what to pass instead, and leaves the map as it was:

```dart
import 'package:mountaya_client/mountaya_client.dart';
import 'package:mountaya_elements_flutter/mountaya_elements_flutter.dart';

final map = MapEngine(Mountaya(credential: .publishable(key: 'pk_live_0a1b')));
map.addMarker(
  const MapMarker(
    id: 'hut',
    position: [6.8652, 45.9237],
    glyph: 'hut',
    label: 'Refuge',
  ),
);
// A member left out keeps the one the marker holds, and the marker keeps its place.
map.editMarker('hut', color: '#e64980');
// [west, south, east, north]: what the map shows stays within it, and null lifts it.
map.setMaxBounds([6.7, 45.8, 7.0, 46.0]);
// A limit left out is kept, and a released one goes back to MapLibre Native's own, 0 and 25.5.
map.setZoomBounds(min: const ZoomLimit.zoom(8), max: const ZoomLimit.zoom(17));
map.setZoomBounds(max: ZoomLimit.released);
```

## Camera, queries and events

```dart
import 'package:mountaya_client/mountaya_client.dart';
import 'package:mountaya_elements_flutter/mountaya_elements_flutter.dart';
import 'package:mountaya_geo/mountaya_geo.dart';

final map = MapEngine(Mountaya(credential: .publishable(key: 'pk_live_0a1b')));
// A move states the members it changes; the bearing and the pitch here are kept.
map.ease(const CameraTarget(center: [6.8652, 45.9237], zoom: 13));
map.fitBounds(
  [6.8, 45.8, 6.95, 45.9],
  const CameraFit(padding: PixelPadding.all(48), maxZoom: 15),
);
map.zoomIn();
// The itineraries drawn under a point of the view, in logical pixels.
final point = map.project([6.8652, 45.9237]);
final segments = [
  for (final feature in map.itinerariesAt(point))
    feature.properties['segment_id'],
];
final ground = await map.elevationAt([6.8652, 45.9237]);
// What a credit button lists: Mountaya's credit, then each source's the map draws.
final credits = map.credits;
var notice = '';
// `events()` is a method: each call hands its listener a stream of its own.
final told = map.events().listen((event) {
  switch (event) {
    case MapEventFeatureTap(:final features):
      notice = [for (final feature in features) feature.layer].join(', ');
    case MapEventAccessRefused(:final status, :final url):
      notice = '$status at $url';
  }
});
await told.cancel();
```

- `jump`, `ease` and `fly` state only the members they change. `fitBounds` frames a box facing north, at the highest zoom that fits the canvas less its padding, and `zoomIn`, `zoomOut` and `resetNorth` step the camera, `resetNorth` turning the pitch back to 0 too, each landing at once where the reader turned animations off.
- A point query (`featuresAt`, `poisAt`, `zonesAt`, `itinerariesAt`) answers at once what the map read at the last tap or hover, never its base map's features, each with the layer that drew it; `queryFeaturesAt` reads the live map at any point and answers once MapLibre has. `elevationAt` asks the Data API for the ground's elevation rather than reading the drawn terrain.
- `events()`, a method, tells each `MapEvent` as a class of its own: `MapEventTap`, `MapEventLongTap`, `MapEventFeatureTap`, `MapEventFeatureHover`, `MapEventFailure`, `MapEventLayersChange`, `MapEventAccessRefused` (a `401`, `402` or `403` to one of the map's own requests) and `MapEventAccessRestored`. A live map asks MapLibre for the features under a hovering pointer only while something listens, and a subscription you open is yours to cancel.
- A refusal stands in `state.isAccessRequired` until a tile of its source loads, so a notice you raise on it comes down by itself. Where reading your client's credential throws, a cookie source or a session source failing, the map sends nothing to the Tile API until a read answers, and tells each request it held back as a `MapEventFailure` whose `cause` is what the read threw.
- `locate()` frames the device's position at zoom 16 at most, and throws a `MapException` naming the reason, `denied`, `noApi` or `unavailable`, where there is no fix. It never asks the reader for location access, and an approximate location reads as `denied`. `MapView` hands the engine `DeviceGeolocation` where you gave it no geolocation of your own, `InertGeolocation` turns locating off, and `Geolocation.fromFunctions` hands in a location stack your app already runs.
- `credits` lists what the map credits, Mountaya first, which its credit button opens as a sheet.

## Your organization, the watermark and the readout

A map reads its organization for one thing, the watermark. `MapView` asks for it as it first draws the map, `MapEngine.loadOrganization()`, through the core's `postOrganizationLookup` with your client's publishable key in the body and no credential sent, and you can ask too:

```dart
import 'package:mountaya_client/mountaya_client.dart';
import 'package:mountaya_elements_flutter/mountaya_elements_flutter.dart';
import 'package:mountaya_geo/mountaya_geo.dart';

final map = MapEngine(Mountaya(credential: .publishable(key: 'pk_live_0a1b')));
// One read per publishable key and origin, shared by every map of the process, its answer kept:
// `null`, and no read, for a client holding no publishable key.
final organization = await map.loadOrganization();
final whiteLabel = organization?.white_label ?? false;
// Where the read stands, in the contract's five states; white label sits on `organization`.
final standing = switch (map.organizationRead) {
  OrganizationRead.waiting => 'waiting',
  OrganizationRead.answered => whiteLabel ? 'white label' : 'answered',
  OrganizationRead.timedOut => "one attempt's budget passed, still asking",
  OrganizationRead.failed => 'failed',
  OrganizationRead.noKey => 'no publishable key, no read',
};
// Whether the mark's frame is held now, by the rule the SDK's own widgets keep clear of it by:
// `true` until the read answers white label.
final keepsClear = isWatermarkKeptClear(
  map.organizationRead,
  whiteLabel: map.organization?.white_label ?? false,
);
// The readout is on unless you turn it off; a long press is told to `events()` either way.
final view = MapView(engine: map, readout: false);
```

- The read is made once per publishable key and Map Studio API origin for as long as the process lives, and shared by every map whose client holds that key there: a read in flight is waited on, and an answer is kept, which `MapEngine.organization` and `state.organization` then hold, and `MapEngine.organizationRead`, the same value as `state.organizationRead`, says where it stands (`OrganizationRead.waiting`, `answered`, `timedOut`, `failed` or `noKey`), `timedOut` once one attempt's time budget has passed with no answer while the read's further attempts go on. A read that fails, or reaches the client's own time budget, is kept by nobody: the load throws what the client threw, and the next load reads again.
- A client holding no publishable key, one holding a share token among them, reads nothing: `loadOrganization()` answers `null` and throws nothing, a closed map's included, since the key is checked before the map's closing, and the read stands at `OrganizationRead.noKey` from the map's making. A closed map whose client holds a key reads nothing more: it answers the organization it held, and throws a `MapException` of kind `MapExceptionKind.closed` where it held none.
- *The watermark.* `MapView` draws the Mountaya watermark in the top-left corner of the map's safe area, the part of the map the device leaves visible, without the status bar, a notch or a cutout, so a map drawn full bleed, outside a `SafeArea`, shows the mark below them, and a map below the insets, or inside a `SafeArea`, starts it at its own corner. The corner is the one the reader sees at the top left, in a right-to-left layout too. The safe area is the insets the operating system reports for its bars and the display's cutout, read from the view's own `viewPadding`, `View.of(context)`, never from an inherited `MediaQuery`: a `MediaQuery.removePadding` or any `MediaQuery` you rewrite above the map moves nothing. It is never the on-screen keyboard, which neither adds to it nor shrinks it: `viewPadding` holds the bars and the cutout whatever stands over them, and the view's `padding`, which Flutter derives as `viewPadding` less the keyboard's `viewInsets`, is never read, so a keyboard coming up or going down moves none of the SDK's own interface, the parts along the map's bottom edge included. The map's place in the window is read again after every frame drawn while it stands, without asking for a frame of its own, so a map in a scroll view, in a sheet or under a transform keeps the mark at its corner as it moves, and a still screen costs nothing. It is the contract's `watermark` artwork, over the canvas, the base map, the layers and the markers and under the popups, the tapped marker's label and the readout among them, and the panels.
- *Its frame is published*, in `mountaya_geo`, so you lay nothing of your own over it, under the four top-level names every native Mountaya SDK publishes it under: `watermarkWidth`, 180 logical pixels, `watermarkHeight`, 180 × 58 / 138, `watermarkInset`, -4, from the safe area's top-left corner on both axes, and `watermarkClearance`, the inset and the height, how far below the safe area's top the frame ends. The layout tokens `ElementLayout.watermarkWidth` and `ElementLayout.watermarkInset` restate the first and the third.
- While the read waits it draws no mark, for one attempt's time budget at most, 35 seconds unless your client names another: once that budget has passed with no answer, `OrganizationRead.timedOut`, it draws the mark, even while the read is retried, until an answer says white label. Once the read answers, it draws the mark unless the organization holds white label, `white_label` true; a read that fails or reaches the client's time budget draws it, and a client holding no publishable key draws it at once. A `MapView` handed a new engine draws and reads that engine's.
- *Keep-clear.* Every part of the SDK's own interface keeps to the safe area and clear of the mark's frame from the map's first draw, while the read waits too, so nothing moves as the mark lands, and gives the corner back only once the read answers white label, as Geo's `isWatermarkKeptClear` answers. A `MapControls` stack in any corner moves clear of the frame by the smallest move, so one in the top-left corner starts below it, and one in the top-right corner of a map too narrow for both stands below it too. A panel opens beside its toggle inside the safe area, and one that would reach over the frame stands below it, never beside it, offered the height under it. The tapped marker's label is drawn above the mark and never over it: it stands 18 logical pixels past its pin toward the end its text runs to, keeps to the safe area and moves clear of the frame by the same smallest move as the readout. A marker whose point leaves the map shows no label, never one held at the map's edge without its pin, and shows it again as its point comes back. The label is written in the `tooltip-fg` token on the `tooltip-bg` token, both read under the scheme in force, its corners rounded at 4 logical pixels. The readout is placed clear of the frame, and so are the credits. Where nothing inside the map clears the frame, the card, the label or the panel opens with its top at the frame's bottom and the map's edge cuts it: the mark is never covered. The map's edge cuts the readout's card and a stack's panel wherever they stand, so no part of either is drawn past it. Keep your own widgets clear the same way, starting `watermarkClearance` below the safe area's top, as the snippet below and Trail do, and stop a sheet you drag up at the safe area's top plus `watermarkClearance`, as Trail's sheet stops.
- *The rule is public.* Geo's `isWatermarkKeptClear(read, whiteLabel:)` is the rule a host follows to keep its own interface clear of the frame exactly when the SDK keeps its own clear: every widget of the SDK's that keeps clear of the frame, the stack, its panels, the readout, the marker's label and the credits, decides by it and by no other test. Over the map's `MapState`, `isWatermarkKeptClear(state.organizationRead, whiteLabel: state.organization?.white_label ?? false)` answers `true` from the map's first draw, while the read waits too, and in every state that draws the mark, and `false` only once the read answers white label, so a widget of yours that follows it holds the corner and gives it back on the same frame as the SDK's. It takes the white label beside the read, since `OrganizationRead.answered` carries none. `sdk-swift` and `sdk-kotlin` publish it under the same name, each over a read that carries the white label itself.
- *The map's own frame.* `MapView` tells its engine where it laid the map out in the window and its safe area, and `MapControls` reads both from the engine it drives, so a stack you lay over more than the map, a header above it among it, still stands in the map's corner, keeps to the map's safe area and clears the mark where the map draws it: its own box decides nothing while a view draws its map. A stack whose map no view draws yet, or no more, keeps to the safe area of the space it is laid in and holds the frame from that safe area's top-left corner as the map's read holds it, by `isWatermarkKeptClear`, so nothing moves as the map appears and a white-label answer releases it. A stack given no map, and a `PanelControl` you use on its own, outside any stack, hold the frame as a waiting read holds it, measured from the top-left corner of the safe area of the space they are laid in: the stack's box, or the overlay the lone control's panel opens in.
- *Right to left.* `MapCorner`'s names are physical corners: `topRight` is the visual top right in a right-to-left layout too, so the default stack and the mark never share a corner, and every keep-clear figure is in those physical coordinates. Only the marker's label reads the text's direction, to choose the side of its pin it stands on.
- A press opens `https://www.mountaya.com/en/`, `/fr/` or the site's root, by the scope's language, in the device's browser, and a screen reader reads it as `watermark.label`. No widget, engine or parameter hides, removes or replaces it: white label is your agreement's, and it alone keeps the mark off. Two ways around it are outside what the SDK can tell from a real answer or its own drawing, and Mountaya's terms of use govern both: an `httpClient:` of yours that answers the organization read itself, and drawing over the map through the `MapLibreMapController` that `onReady` hands back, whose snapshot records the canvas alone, without the mark.
- *Nothing else is read.* The answer decides the watermark alone, its `white_label`. Which controls stand, the units, the words' and the labels' language, the base map and its variant, and the accent are what your code states, else the SDK's own, never your organization's embed settings or theme, so what a map shows is read off your code and never changes from afar.
- *The readout.* A right-click or a long press opens a readout at its point, `state.readout`, a `MapReadout` drawn 288 logical pixels wide, its top-left corner at the point, flipped to the left of it or above it where it would leave the safe area, then moved clear of the watermark's frame by the smallest move, in place of one already open: at zoom 13 and above the topmost point of interest and the zone drawn there, its level as its word alone in the level's colour, the terrain's altitude, slope and aspect read off the elevation tiles, and below it a note to zoom in; at any zoom the band the classic overlay draws there, the overlay named in the scope's language, beside the moment the map shows; and the coordinates, with a copy action beneath them, written in the accent, that writes the latitude then the longitude to five places. The band is read once, as the readout opens, and the moment each time its card is drawn, from the map's pin, `state.instant`, so a pin moved while the readout stands moves its moment and leaves its band as it was read: a `MapReadout` holds no moment of its own. The moment is written in the device's own time zone, never one your app hands: the view reads the zone as it is built and again as each readout opens, since a traveller crosses zones. Where a moment cannot be written, before the first read answers, where the device names no zone, or where `formatDateTime` holds no zone of that name, the row that would carry it is left out: the line under the band that writes its moment, the moment's own row, and a zone's window, whole, where either bound it states cannot be written. Nothing stands in its place, no moment in UTC, no ISO 8601 string and no empty word. It is written in the scope's words, its figures in the SDK's default units in the scope's language (the metric system, a speed, degrees and Celsius), the aspect in whole degrees beside its direction's word, `123° · South-East` in English, and holds no place link, no waypoint action and no street-level view.
- At zoom 13 and above the readout reads the elevation source the layers catalogue names, its TileJSON at `elevation.url` and the tiles its template fills, through your client's tile transport, under the credential the base map is drawn with, a publishable key carrying `tiles` or a share token, and needs no session token. A tap closes it, and so does a camera move, yours or the reader's, as it starts; an answer for a readout since closed or replaced lands nowhere, and a tile that fails leaves it without terrain. `MapView(readout: false)` turns it off: nothing opens and nothing is read, and the press is still told to `events()` as a `MapEventLongTap`.
- Every rule under these is Geo's, for a screen of your own: `organizationWatermark` the mark's frame and link, `isWatermarkKeptClear` whether nothing may lay over that frame as the read stands, `watermarkClearance` how far below the safe area's top its frame ends, `readoutRows` and `readoutCopy` a readout's rows and its copied pair, and `panelLayoutOf` the frame of a panel the controls open.

A search box laid over the top of a full-bleed map, inside a `SafeArea`, starts below the mark's frame, as the README lays one:

```dart
import 'package:flutter/widgets.dart';
import 'package:mountaya_client/mountaya_client.dart';
import 'package:mountaya_elements_flutter/mountaya_elements_flutter.dart';
import 'package:mountaya_geo/mountaya_geo.dart';

final map = MapEngine(Mountaya(credential: .publishable(key: 'pk_live_0a1b')));
final screen = Stack(
  children: [
    Positioned.fill(child: MapView(engine: map)),
    SafeArea(
      child: Padding(
        padding: EdgeInsets.fromLTRB(12, watermarkClearance + 8, 12, 12),
        child: SearchControl(map: map),
      ),
    ),
  ],
);
```

## Controls, panels and search

- `MapControls(map:, ...)` floats in one corner of the map, top right as the reader sees it, whichever way the text runs, unless you name another `corner:`: a flag per control (`zoom`, `compass`, `geolocate`, `layers`, `pois`, `preferences`), the open panel and the unit preferences as controlled values with their `on…Changed`, and your own controls as `children`. Each flag is a plain `bool` with a fixed default, which a flag you leave out takes: `zoom`, `compass`, `layers` and `preferences` are `true`, and `geolocate`, `pois` and `offersTime` are `false`, the set a new organization's embed shows. A flag you state, true or false, stands, and none is read from your organization. The preferences start at the SDK's default units in the scope's language where you hold none. Each control drives the map, and `enabled: false` shuts them all. One panel is open at a time, yours included, and it opens beside its toggle, toward the inside of the map, and stays inside the map's safe area, laid out against the map's size rather than the screen's. A stack in any corner keeps to the map's safe area, so a full-bleed map needs no padding of yours around it, and moves clear of the watermark's frame by the smallest move, so one in the top-left corner starts below it; the safe area and the frame are the map's own, read from its engine, so a stack laid over more than the map still stands in the map's corner. A panel that would reach over the frame stands below it, never beside it, offered the height under it, and where less than one touch target stands there, it opens whole at the frame's bottom and the map's edge cuts it. `DownloadControl` and `DirectionsControl` drive nothing of the map's, so their `onTap` is required, and `ZoomControl`, `CompassControl`, `GeolocateControl` and `PanelControl` are composed apart to answer a press their own way. A `PanelControl` you use on its own, outside any stack, holds its own panel and opens it in the app's overlay, inside that overlay's safe area and clear of a frame measured from its top-left corner.
- `MapControls(offersTime:, thumbnail:)` hands the time and the base maps' pictures to the stack's own layers panel, the time offered only where you pass `offersTime: true`. `LayersPanel(selection:)`, over a `LayersSelectionEngine(map:)` your `State` makes and closes, `PoiPanel` and `PreferencesPanel` draw the same models wherever you place them. A layers panel lists the map studio's sections: the base maps as picture cards, the enrichments as switches, the classic overlays as picture cards one category at a time, and the time where you offer it, a slider an hour a stop from 71 hours back to 144 ahead, laid out around `package:clock`'s `clock`. Offer it only where your organization's overlay time control allows it: the Tile API refuses a publishable key or a share token a stamped tile asked more than 15 minutes from now.
- Every button, and every row a panel or a table draws, is the touch target the platform names across, 48 density-independent pixels on Android and 44 points on iOS, and is pressed from a hardware keyboard too, with a ring 2 pixels wide in the `focus-ring` token while the keyboard's focus stands there.
- A panel the stack opens lays out as the embed's, by Geo's `panelLayoutOf`: 340 logical pixels wide, or the width its corner leaves on a map no wider than 576, no taller than the map less the panel's top inset, and 16 less on that narrow map, under a title row naming it that stays while its body scrolls. The layers panel's cards stand three to a row, 98 by 77, their pictures 52 tall and 40 on the narrow map, and the preferences panel offers each option as a card, two to a row, 152 by 57. Every measure is the tokens table's `layout` group, printed as `ElementLayout`. A panel you place outside a stack scrolls within 420 logical pixels.
- Every widget takes its words and glyph sets from the `MountayaScope` above it, and its colours from its tokens, read under the colour scheme in force, the platform's brightness unless the scope states one: a dark scheme draws the tokens' dark values, and a value you state with no dark value stands in both. `MapView` draws its markers, and the controls and the readout their accent, in the same tokens, and no colour is read from your organization. Each widget also takes `strings`, words of its own by path, `{'controls.zoomIn': 'Plus près'}`, which replace the scope's for that widget alone.

```dart
import 'package:flutter/widgets.dart';
import 'package:mountaya_client/mountaya_client.dart';
import 'package:mountaya_client/rest_schema.dart' as rest_schema;
import 'package:mountaya_elements_flutter/mountaya_elements_flutter.dart';
import 'package:mountaya_geo/mountaya_geo.dart';

final map = MapEngine(Mountaya(credential: .publishable(key: 'pk_live_0a1b')));
MapPanel? open;
var units = const UnitPreferences(language: 'fr');
// A scope nested in another takes every setting it does not state from it.
final screen = MountayaScope(
  statement: const ElementsScopeStatement(
    language: rest_schema.Language.fr,
    locale: 'fr-CH',
  ),
  tokens: ElementTokens.standard.copyWith(
    accent: const ThemeToken(light: HexColor(hex: '#e9501e')),
  ),
  child: Stack(
    children: [
      MapView(engine: map),
      MapControls(
        map: map,
        // A flag you state stands; one left out takes its fixed default.
        pois: true,
        geolocate: false,
        openPanel: open,
        onOpenPanelChanged: (panel) => open = panel,
        unitPreferences: units,
        onUnitPreferencesChanged: (next) => units = next,
        strings: const {'controls.zoomIn': 'Plus près'},
      ),
    ],
  ),
);
```

Every rule under the widgets is Geo's, so a screen of your own reads the same words, tokens and models:

```dart
import 'package:mountaya_client/rest_schema.dart' as rest_schema;
import 'package:mountaya_geo/mountaya_geo.dart';

// A scope nested in another takes every setting it does not state from it.
final french = scopeOf(
  ElementsScope.standard,
  const ElementsScopeStatement(
    language: rest_schema.Language.fr,
    locale: 'fr-CH',
  ),
);
final tokens = ElementTokens.standard.copyWith(
  accent: const ThemeToken(light: HexColor(hex: '#e9501e')),
);
final results = {'one': '{count} résultat', 'other': '{count} résultats'};
print(french.word('controls.zoomIn'));
print(themeTokenValue(tokens.controlBg, ThemeScheme.dark).hex);
print(countedText(results, 1234, rest_schema.Language.fr));
```

`SearchControl(map:)` is a search box over the Data API's unified search, through your map's client:

- Once the typing pauses (150 ms) a round asks one request per branch, six by default (itineraries, places, ways, points of interest, zones, collections): pass `targets:` with only the branches the screen shows. A round starts confined to the visible area, asks once more everywhere when that finds nothing, and asks again as the camera comes to rest while the list is open.
- A pick frames the result, or flies to its point, and draws the map's search highlight in your accent; the control takes the highlight down as it leaves. `onSelected` takes a pick over, `fetch` sends the box's rounds through a function of yours in place of the map's client, `wording` words a row's title and second line, `units` writes its figures, and `onError` is handed each failed request once.
- A failed branch shows a line of its own while the others answer, either way: the elements' word `search.error` beside `search.retry`, never the API's message, which is English whatever the reader's language and stays on the error for you to log.
- The list shows while the focus stands anywhere in the control, the box, a filter chip, the scope's toggle, a retry or a row, over a query that is not white space alone and that a pick has not dismissed, so a hardware keyboard walks from the box to the rows. Geo's `isSearchListShown(hasFocus:, query:, isDismissed:)` answers it, for a list of your own drawn over a `SearchEngine`.
- `query` and `isConfined` are controlled pairs, each with its `on…Changed`; left out, the box shows its engine's own.
- Handed your own `SearchEngine` as `engine:`, the box renders and drives it and never configures it nor closes it, your engine's configuration standing in for `targets`, `language`, `limit`, `wording` and `fetch`. A `SearchEngine` starts unconfined, where the box's own starts confined: build yours with `isConfined: true` to search the visible area. A typing pause of your own is a `SearchPause.of(duration)`, which answers `null` below zero, and `SearchPause.standard` is the 150 ms default.

```dart
import 'package:flutter/widgets.dart';
import 'package:mountaya_client/mountaya_client.dart';
import 'package:mountaya_elements_flutter/mountaya_elements_flutter.dart';
import 'package:mountaya_geo/mountaya_geo.dart';

final mountaya = Mountaya(
  credential: .publishable(key: 'pk_live_0a1b', sessionToken: const .value('sess_2c3d')),
);
final map = MapEngine(mountaya);
Object? failed;
// An engine of your own, which your State makes and closes, confined as the box's own is.
final search = SearchEngine(
  configuration: SearchConfiguration(
    fetch: (input, signal) => mountaya.data.search(
      input: input,
      options: RequestOptions(signal: signal),
    ),
    language: dataLanguageFor('fr-CH'),
  ),
  isConfined: true,
);
final screen = Stack(
  children: [
    MapView(engine: map),
    Positioned(
      left: 16,
      top: 16,
      child: SearchControl(
        engine: search,
        map: map,
        units: const UnitPreferences(language: 'fr-CH'),
        onError: (error) => failed = error,
      ),
    ),
  ],
);
```

`map.setSearchHighlight(pickTarget(row.payload).mark, accent: ...)` marks a pick of a list of your own as the box marks one, and `setSearchHighlight(null)` takes it down. Hand it the accent your tokens read under the scheme in force, `themeTokenValue(MountayaScope.tokensOf(context).accent, MountayaScope.schemeOf(context))`: left out, it is the standard tokens' light accent, whatever tokens you restyled and whatever scheme is in force.

## Elevation profile, tables and a place's card

An element handed an itinerary's id reads it through `ItineraryResourceEngine`, over an `ItineraryResourceCache` you make once per client, over the function that reads an itinerary through it, and hand to every element, so two elements over one itinerary read it once. The cache reads through your client, and the elements never call the network themselves:

```dart
import 'package:flutter/widgets.dart';
import 'package:mountaya_client/mountaya_client.dart';
import 'package:mountaya_client/rest_schema.dart' as rest_schema;
import 'package:mountaya_elements_flutter/mountaya_elements_flutter.dart';
import 'package:mountaya_geo/mountaya_geo.dart';

final mountaya = Mountaya(credential: .publishable(key: 'pk_live_0a1b'));
final map = MapEngine(mountaya);
// One cache per client: every element reading through it shares its reads.
final itineraries = ItineraryResourceCache(
  (id, surface) async => (await mountaya.studio.itineraries.getItinerary(
    itinerary_id: id,
    query: rest_schema.GetItineraryQuery(surface: surface),
  )).data,
);
String? leg;
final screen = Column(
  children: [
    SizedBox(height: 320, child: MapView(engine: map)),
    SizedBox(
      height: 220,
      child: ItineraryProfile(
        cache: itineraries,
        itineraryId: 'itn_4e5f',
        map: map,
        parts: const {ProfilePart.tooltip, ProfilePart.distanceAxis},
        // A leg's chip is pressed only where you listen, handed the leg's id; it writes nothing to
        // the map.
        onSegmentTap: (id) => leg = id,
      ),
    ),
    Expanded(
      child: ItinerarySegmentTable(
        cache: itineraries,
        itineraryId: 'itn_4e5f',
        map: map,
        strings: const {'table.title': 'Étapes'},
      ),
    ),
  ],
);
// Once your app has saved the itinerary, every element over it reads it again.
itineraries.invalidate('itn_4e5f');
```

Each element reads its itinerary one of two ways, each a constructor of its own, so an element handed neither or both does not compile: the unnamed one reads `itineraryId` through your `cache:` with an engine of its own, which it closes as it goes, and the named `.engine` constructor renders an `ItineraryResourceEngine` you made, which it reads and never closes, the itinerary chosen by your engine's `configure`:

```dart
import 'package:flutter/widgets.dart';
import 'package:mountaya_client/mountaya_client.dart';
import 'package:mountaya_client/rest_schema.dart' as rest_schema;
import 'package:mountaya_elements_flutter/mountaya_elements_flutter.dart';
import 'package:mountaya_geo/mountaya_geo.dart';

final mountaya = Mountaya(credential: .publishable(key: 'pk_live_0a1b'));
final itineraries = ItineraryResourceCache(
  (id, surface) async => (await mountaya.studio.itineraries.getItinerary(
    itinerary_id: id,
    query: rest_schema.GetItineraryQuery(surface: surface),
  )).data,
);
// Your engine, which your State makes, points at an itinerary and closes in dispose.
final reading = ItineraryResourceEngine(itineraries, itineraryId: 'itn_4e5f');
final roadbook = ListView(
  children: [
    SizedBox(height: 220, child: ItineraryProfile.engine(engine: reading)),
    ItinerarySegmentTable.engine(engine: reading),
    // Cut-offs are written only by a writer you hand, as the device's time zone below shows.
    ItineraryWaypointTable.engine(engine: reading),
  ],
);
// The three elements follow the engine to the next itinerary.
reading.configure(itineraries, 'itn_9a8b');
reading.close();
```

- `ItineraryProfile` is the stat strip and the elevation curve with its places pinned on it, and, as the `ProfilePart`s you ask add, the scales, a band strip, a chip per leg, the card at the cursor and a navigator over the window shown. `ItinerarySegmentTable` states a row per leg, `ItineraryWaypointTable` a row per pass with a chip per service, and `WaypointCard(place:)` one place.
- A scrub over the profile, or a row pointed at, pins a marker on the `map:` you hand it and lights the leg. Elements over one map pin under ids of their own and take down only what they wrote, as they leave. `onHover` takes those links over, `enabled: false` draws an element and drives nothing, and a window and a choice of services are controlled values, `window:` with `onWindowChanged`, `picked:` with `onPickedChanged`.
- A cut-off, and a place's `date` field, are written only by your `formatCutoffAt`, in the time zone the device keeps, which [The device's time zone](#the-devices-time-zone) reads. Without it none is shown, so where the zone cannot be written hand none, never a writer that answers the instant in UTC, as ISO 8601 writes it, or an empty word.
- `units:` writes every figure; without it the scope's language in metric. A read that fails is handed to `onError`, and the element draws its empty state.
- Call `invalidate(id)` on the cache once your app has saved or published the itinerary, so every element over it reads it again. The cache keeps the sixteen answers read last, and holds the engines watching it weakly; close the ones you make all the same.
- `WaypointCard` opens a link at its address in the app the device opens it in, the browser, the phone or the mail app, or hands it to your `onLinkTap` in place of opening it, and draws a photo with your `photoBuilder`, your own image loader's, or loads it from its address where that is a web address.

Every figure the elements draw is a rule of Geo's, so a screen of your own states the same rows and bands:

```dart
import 'package:mountaya_client/mountaya_client.dart';
import 'package:mountaya_geo/mountaya_geo.dart';

final client = Mountaya(credential: .publishable(key: 'pk_live_0a1b'));
final itinerary = await client.studio.itineraries.getItinerary(
  itinerary_id: 'itn_4e5f',
);
// The projections every data element reads, and the rows a segment table states.
final resolved = ResolvedItinerary(itinerary.data);
final series = buildElevationSeries(resolved.geometry);
const units = UnitPreferences(language: 'fr');
for (final row in itinerarySegmentRows(series, resolved.legs)) {
  final band = formatAltitudeRange(
    row.metrics.altitudeMin,
    row.metrics.altitudeMax,
    units,
  );
  print(
    '${row.name}: ${formatDistance(row.metrics.sectionDistance, units)}, $band',
  );
}
await client.close();
```

## The device's time zone

`deviceTimeZone()` reads the IANA name of the zone the device keeps, `Europe/Paris`, over the elements package's own channel, since a Dart `DateTime` knows UTC and an offset and never a zone's name. Hand it to `formatDateTime`, and read it again as the app comes back to the foreground, since a traveller crosses zones. Where it answers `null`, as it does where no native side answers, or `formatDateTime` holds no zone of the name it answers, write no moment rather than one in another zone: hand the elements no `formatCutoffAt`, so they write no cut-off, and leave out the line that would carry a moment of your own, as the map's readout and Trail leave theirs out. Never write one in UTC, as ISO 8601 writes it, or as an empty word:

```dart
import 'package:mountaya_client/mountaya_client.dart';
import 'package:mountaya_elements_flutter/mountaya_elements_flutter.dart';
import 'package:mountaya_geo/mountaya_geo.dart';

// The writer of each cut-off in the zone the traveller stands in, its date medium and its time of
// day short, in their language, or none where no cut-off can be written: while the device names no
// zone, and where the tz data holds none of that name. `formatDateTime` answers `null` for a zone's
// name alone, whatever the moment, so one moment it writes says it writes them all.
String Function(DateTime cutoff)? cutoffWriter(String? zone) {
  if (zone == null) return null;
  String? written(DateTime cutoff) => formatDateTime(
    cutoff,
    'fr-FR',
    zone,
    dateLength: DateLength.medium,
    timeLength: TimeLength.short,
  );
  if (written(DateTime.utc(1970)) == null) return null;
  return (cutoff) =>
      written(cutoff) ?? (throw StateError('$zone is no longer written.'));
}

final mountaya = Mountaya(credential: .publishable(key: 'pk_live_0a1b'));
final itineraries = ItineraryResourceCache(
  (id, surface) async =>
      (await mountaya.studio.itineraries.getItinerary(itinerary_id: id)).data,
);
final places = ItineraryWaypointTable(
  cache: itineraries,
  itineraryId: 'itn_4e5f',
  formatCutoffAt: cutoffWriter(await deviceTimeZone()),
);
```

A test states the zone through `withDeviceTimeZone(zone, body)`, which runs `body` in a zone where `deviceTimeZone()` answers what you name, `null` among it; it is for tests alone.

## Navigation

`DeviceNavigationEngine<Request>(route:, location:, voice:)` follows a route on an Android or iOS phone or tablet. Its route source is your own function over your own client, handed the request and an `AbortSignal` a stop or a close aborts, typically one Data API `directions` request whose steps `readDirectionsSteps` reads into a `NavigationRoute`; the engine calls nothing itself. `start` asks for the first route, and `state` reports its `status` (`idle`, `routing`, `navigating`, `offRoute`, `rerouting`, `arrived`, `failed`), the route followed, the progress and why the last route request failed.

```dart
import 'package:mountaya_client/data_schema.dart' as data_schema;
import 'package:mountaya_client/mountaya_client.dart';
import 'package:mountaya_geo/mountaya_geo.dart';
import 'package:mountaya_navigation_flutter/mountaya_navigation_flutter.dart';

final mountaya = Mountaya(
  credential: .publishable(key: 'pk_live_0a1b', sessionToken: const .value('sess_2c3d')),
);
var notice = '';
// A fix once the device has moved 5 m, each failure told to `onError` rather than thrown.
final location = DeviceLocationSource(
  rate: LocationRate.walking,
  onError: (error) {
    if (error is LocationException &&
        error.kind == LocationExceptionKind.permissionRevoked) {
      notice = 'Location access was withdrawn';
    }
  },
);
final voice = SpeechNavigationVoice(
  language: 'fr-FR',
  // Your words for each instruction, which is a copy key and its arguments. An instruction you
  // answer null for is not said.
  words: (instruction) => switch (instruction.key) {
    NavigationInstructionKey.turnLeft =>
      'Tournez à gauche sur ${instruction.name}',
    NavigationInstructionKey.turnLeftPlain => 'Tournez à gauche',
    NavigationInstructionKey.goal ||
    NavigationInstructionKey.goalPlain => 'Vous êtes arrivé',
    _ => null,
  },
  onError: (error) {
    if (error is SpeechException &&
        error.kind == SpeechExceptionKind.engineUnavailable) {
      notice = 'No voice on this device';
    }
  },
);
// A voice made up front and prepared learns before the first maneuver whether its engine started.
await voice.prepare();
final navigation = DeviceNavigationEngine<List<List<double>>>(
  // Your route source: one Data API request, its steps read into one vocabulary.
  route: (waypoints, signal) async {
    final found = await mountaya.data.directions(
      input: data_schema.DirectionsInput(
        activity: data_schema.ActivitySlug.hikingAndTrail,
        waypoints: waypoints,
      ),
      options: RequestOptions(signal: signal),
    );
    if (found.routes?.firstOrNull case data_schema.DirectionsRoute(
      geometry: GeoJsonLineString(:final coordinates),
      :final steps,
      :final duration,
    )) {
      final read = readDirectionsSteps(
        steps,
        coordinateCount: coordinates.length,
      );
      return NavigationRoute(
        line: coordinates,
        steps: read.steps,
        duration: duration,
      );
    }
    throw Exception('No route joins these waypoints.');
  },
  location: location,
  voice: voice,
);
navigation.start([
  [6.8652, 45.9237],
  [6.9271, 45.9682],
]);
```

- The engine never asks for a new route on its own. A traveller past 50 m from the route reads `offRoute`, and `reroute` is the one way to ask for the next route; one route request is in flight at a time.
- Each maneuver is said once per route, only while the traveller is on it, 50 m before the step that leads to it ends, by Geo's own plan, `guidancePlanOf` and `duePrompt`. An instruction is a key and its arguments, never a sentence: `NavigationInstructionKey` is a Dart `enum`, so a `switch` that names every key, with no wildcard, is told by the analyzer of each key a later contract adds. `continue` is a reserved word, so its key is `NavigationInstructionKey.continue_`.
- `SpeechNavigationVoice(words:, language:, fallbackLanguage:, onError:)` says your sentence through `AVSpeechSynthesizer` or `TextToSpeech`, in the language you name, else its `fallbackLanguage`, else the platform's own voice, lowering other apps' audio while it speaks. Its `onError` is handed a `SpeechException` whose `kind`, an open `SpeechExceptionKind`, is `engineUnavailable`, once, where Android's speech engine did not start, which `prepare()` learns as it completes, or `audioRefused` for each sentence whose audio the platform refused, said all the same. `close()` shuts the speech engine down, and `InertNavigationVoice`, the default, says nothing.
- `DeviceLocationSource(rate:, backgroundUpdates:, onError:)` reads the device's satellite position while your app holds location access at full accuracy, and never asks for it: a traveller who allowed only an approximate location is read nowhere rather than kilometres away. `LocationRate.navigation`, the default, reads every fix a navigation reads; `LocationRate.walking` a fix once the device moved 5 m, which still says a prompt on time at a walker's pace. It reads the permission again as the app resumes, and on `recheckPermission()`, which you call from the result of your own request. Its `onError` is handed a `LocationException` whose `kind`, an open `LocationExceptionKind`, is `noProvider`, `providerDisabled`, `permissionRevoked`, `platformFailed` (the platform's error in `detail`), `backgroundUndeclared` or `audioUndeclared`, the words every native SDK shares, so a `switch` over one keeps a default.
- A source or a voice given no `onError` drops each failure, nothing thrown and nothing in the zone, and a debug build writes each to the console once, so a missing `onError` shows while you develop.
- `ReplayLocationSource(metersPerSecond:)` walks each route at a speed you name, for a demo, a recording or a test under `fake_async`; `LocationSource.fromStream` states the positions of a location stack your app already runs; `InertLocationSource`, the default, states nothing, and you hand each position to `setPosition`.
- The app declares what it reads: `NSLocationWhenInUseUsageDescription` in `ios/Runner/Info.plist`, and `ACCESS_COARSE_LOCATION` beside `ACCESS_FINE_LOCATION` in `android/app/src/main/AndroidManifest.xml`; the plugin declares no permission. Background location is an opt-in, yours and its store review's: `DeviceLocationSource(backgroundUpdates: true)` keeps reading with the screen off only where the app declares `location` under `UIBackgroundModes`, with `audio` beside it for the voice, and on Android `ACCESS_BACKGROUND_LOCATION` or a foreground service of type `location` it runs itself; where it declares neither, the source tells `backgroundUndeclared` as it starts and reads while the app is in use.
- A saved itinerary is followed whole as one route: `readItineraryRoute(itinerary.segments, waypoints: itinerary.waypoints)` joins its segments in their chain order, and says every arrival but the last as a waypoint passed, named by the place standing there, which your words say with `NavigationInstructionKey.waypoint` and `waypointPlain`.
- The engine closes neither seam: the app that made each closes it. In Flutter, `navigation.asValueListenable()` reads its state for a `ValueListenableBuilder`. No navigation screen ships: draw one over its state with `mountaya_elements_flutter`, or your own widgets.
- On the Dart VM and in code that holds no device, `RouteFollowingEngine` in `mountaya_geo` is the same navigation over the same route source, with the positions you hand it. Code against the `NavigationEngine` interface, which all three engines implement.

## Tests with no renderer and no device

- `ScriptedMapSurface(engine, canvas:)` draws a map nowhere: it answers what a renderer would, records each move and fit, and plays taps, long taps, hovers, failed requests and loaded tiles, which the engine tells as the live renderer has it tell them. Under `flutter test`, where no MapLibre platform is registered, `MapView` draws on it, so a widget test of your screen needs no device:

```dart
import 'package:mountaya_client/mountaya_client.dart';
import 'package:mountaya_elements_flutter/mountaya_elements_flutter.dart';

final map = MapEngine(Mountaya(credential: .publishable(key: 'pk_test_0a1b')));
final surface = ScriptedMapSurface(map, canvas: const [800, 600]);
// A fit lands where this SDK frames the box on the canvas, and the surface records it.
map.fitBounds([6.8, 45.8, 6.95, 45.9]);
final framed = surface.frames.last;
// A tap plays as the live renderer tells one: a point of the canvas, and the place under it.
final tapped = map.events().firstWhere((event) => event is MapEventTap);
surface.tap([400, 300], [6.875, 45.85]);
final event = await tapped;
map.close();
```

- `ScriptedNavigationEngine` is the engine in a test, which answers each route request itself and reports exactly what `DeviceNavigationEngine` reports:

```dart
import 'package:mountaya_geo/mountaya_geo.dart';

final navigation = ScriptedNavigationEngine<String>();
navigation.start('Refuge du Couvercle');
navigation.sent[0].answer(
  const NavigationRoute(
    line: [
      [6.8652, 45.9237],
      [6.9271, 45.9682],
    ],
    duration: 5400,
  ),
);
navigation.setPosition([6.9271, 45.9682]);
print(navigation.state.status); // arrived
navigation.close();
```

- `InertGeolocation`, `InertLocationSource` and `InertNavigationVoice` stand in for the device, `withDeviceTimeZone` states the device's zone, and every wait runs on Dart's timers and `package:clock`, so a test under `fake_async` moves time when it says so. The client's own seam, `httpClient:`, is in `references/client.md`.

## Traps to avoid

- Declaring `maplibre_gl`, a location plugin or a speech plugin in the app for anything but the `MapLibreMapController` that `onReady` hands back. The packages bring what they need, and a second declaration becomes your migration on its next release.
- Setting `maplibre_gl`'s own HTTP headers or request limits. They take the request hook off, and the map's requests leave with no credential.
- Building a `MapEngine` over a client whose session token is a function, or under a secret key. It refuses both where you make it: hand it the session engine or a value.
- Building a `MapEngine` with no base map and reading the blank map as a credential problem. Call `setTerrain()` or name a style.
- Trying to hide the Mountaya watermark: a widget stacked over the top-left corner of the map's safe area, a `ClipRect` or an offset that pushes the corner out of view, a screenshot of the map shown in its place, an `httpClient:` of yours answering the organization read, or a drawing over the map through the `MapLibreMapController` of `onReady`. No parameter turns it off, by design: white label is your organization's agreement, and it alone keeps the mark off, and Mountaya's terms of use govern the two ways around it the SDK cannot tell apart, your own answer to the read and your own drawing over the map.
- Laying a search box, a toolbar or a sheet's top at the top of a full-bleed map and covering the mark. The mark stands below the status bar, a notch or a cutout, its frame ending `watermarkClearance` below the safe area's top: start your widget below it, as the snippet in [Your organization, the watermark and the readout](#your-organization-the-watermark-and-the-readout) does, and stop a sheet dragged up at that line, as Trail does.
- Moving the mark to the top right in a right-to-left layout, or reading `MapCorner.topRight` as the reader's leading corner. The mark stands at the visual top left whichever way the text runs, and `MapCorner`'s names are physical corners.
- Measuring your widget's top from a `MediaQuery` you rewrote above the map, a `MediaQuery.removePadding` among them. The mark measures its corner from the view's own `viewPadding`, `View.of(context)`, whatever a `MediaQuery` above it says: lay your widget inside a `SafeArea` under no rewritten `MediaQuery`, as that snippet does. A `SafeArea` reads `MediaQuery`'s `padding`, which Flutter takes from the view's `padding`, `viewPadding` less the keyboard's `viewInsets`: while the keyboard stands its bottom inset drops to none, so a widget of yours along the map's bottom edge moves where the SDK's own do not, while its top, which the keyboard never reaches, holds.
- Expecting the mark to wait for the organization read as long as the read takes. It waits one attempt's time budget, 35 seconds unless your client names another, then is drawn while the read is retried, `OrganizationRead.timedOut`, and only a later answer of white label takes it off.
- Expecting a map to follow your organization's embed settings or theme: its controls, its units, its language, its base map or its accent. A map reads `white_label` alone. Each `MapControls` flag takes its fixed default where you leave it out, the zoom, the compass, the layers toggle and the preferences toggle on and the rest off, so state `false` for each control you mean to keep off and `true` for each you mean to add.
- Calling `postOrganizationLookup` yourself to learn whether the map draws the mark. `MapEngine.loadOrganization()` is the same read, shared with every map of the key and origin, and a second read of your own spends a request the map has already made.
- Reading the mark on a white-label organization's map as a defect of the map. Its read failed: the lookup answers `404` for a key carrying neither `publishing` nor `studio-embedded`, a revoked key and a canceled organization's alike, and a failed read draws the mark. Give the map a key carrying `publishing`.
- Catching an exception from `loadOrganization()` to learn that a share token's map reads no organization. A client holding no publishable key answers `null` and throws nothing, a closed map's included, the map's `organizationRead` stands at `OrganizationRead.noKey` from its making, and the map draws the watermark at once. Read the result as nullable, `organization?.white_label ?? false`.
- Handing `terrainFromElevationTiles` premultiplied bytes, `ImageByteFormat.rawRgba`, which changes every pixel that is not fully opaque. Decode with `rawStraightRgba`, so a pixel's channels are the ones its encoding wrote.
- Making an engine, a stream or a listenable inside `build`, or never closing one. Make each once in `initState`, and close it in `dispose`.
- Making an `ItineraryResourceCache` per element, or per build. Make one per client, or every element reads the itinerary again.
- Handing an element both an id and an engine, or expecting the `.engine` constructor to close your engine. Each element takes one of the two, and closes only the engine it made.
- Leaving out `formatCutoffAt` and expecting cut-offs, or writing one in the device's offset rather than its zone. Read `deviceTimeZone()`.
- Writing a moment in UTC, as ISO 8601, or as an empty word where the device names no zone or `formatDateTime` holds none of its name. Hand no cut-off writer there and leave the line out, as the readout and Trail do.
- Writing a cut-off with a `DateFormat` of `package:intl`'s yourself. A French reader then reads `1 janvier` where `formatDateTime` writes `1er janvier`, and a date that may break across two lines: write it with `formatDateTime`.
- Expecting `events` to be a getter. It is a method, `events()`, each call a stream of its own, and a subscription you open is yours to cancel.
- Waiting for the engine to reroute by itself. It reports `offRoute`, and your app calls `reroute`.
- Writing the spoken sentences in the SDK's place. An instruction is a key and its arguments, and the words are your app's, in the user's language.
- Making a voice as navigation starts and learning at the first maneuver that the device has no speech engine. Make it up front, and `await voice.prepare()`.
- Expecting the SDK to ask for location access, or to keep reading in the background. Both are your app's.
- Building a `SearchEngine` and expecting it to search the visible area. It starts unconfined, where `SearchControl`'s own starts confined: pass `isConfined: true`.
- Calling `setSearchHighlight` with no accent and expecting your tokens or your dark scheme. Its default is the standard light accent.
- Adding search branches, overlays or enrichments the user did not ask for. Each one is Data API or Tile API usage on every keystroke, pan or zoom.
