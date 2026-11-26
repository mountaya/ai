---
name: mountaya-sdk-dart
description: >-
  Mountaya SDKs & Elements for Dart and Flutter: the sdk-dart packages
  mountaya_client, mountaya_admin, mountaya_geo, mountaya_navigation_flutter
  and mountaya_elements_flutter, for pub.dev. Use when adding a package to a
  Flutter app on Android or iOS, a Dart server or a command-line tool,
  choosing which package answers a need, calling the Map Studio API, the Data
  API or the Tile API through the Mountaya client, keeping a session token
  fresh with SessionTokenEngine, handling MountayaException and its
  subclasses, minting a session token, running an organization or verifying
  a webhook on a Dart server with mountaya_admin, showing a map with
  MapEngine and MapView, its watermark and its readout, adding MapControls,
  SearchControl, an ItineraryProfile or the itinerary tables, reading the
  terrain off the elevation tiles, reading the device's time zone, or
  navigating with DeviceNavigationEngine.
---

# Mountaya SDKs & Elements for Dart and Flutter

Five packages released together: a typed client for every Mountaya API, its admin unit for the servers that run an organization, the rules Mountaya decides by, navigation on the device, and the map with its elements in Flutter.

## Pinned facts

- **Install.** Five packages on pub.dev, `mountaya_client`, `mountaya_admin`, `mountaya_geo`, `mountaya_navigation_flutter` and `mountaya_elements_flutter`, published together at one version, each naming its siblings at exactly that version, so a build moves them together. `0.1.0`, the first release, is the current one as of 2026-11: add every package at it. An app adds the packages it uses with `flutter pub add`, and a Dart server or command-line tool the pure ones with `dart pub add`.
- **Floors and platforms.** As a snapshot of `0.1.0` taken 2026-11: the three pure packages, `mountaya_client`, `mountaya_admin` and `mountaya_geo`, need Dart 3.10 or newer, the release whose dot shorthands a credential is written with, and name no platform. The two plugins need Dart 3.12 or newer and Flutter 3.44 or newer, run on Android from API level 24 or newer, and on iOS 14.0 or newer for `mountaya_navigation_flutter` and iOS 15.5 or newer for `mountaya_elements_flutter`, which takes `maplibre_gl`'s floors as its own. Each pubspec and each plugin's build files are the authority, and the README's floors table under Install their one copy. No web build and no desktop build is published: a Flutter web or desktop app gets nothing from this SDK, and a web page is the `mountaya-sdk-typescript` skill's.
- **Five questions, five packages.** `mountaya_client` gets Mountaya data. `mountaya_admin` runs an organization from a server: its members, keys, invitations, billing and users, the mint of its session tokens, its webhook endpoints and the verification of a delivery; an app never adds it, and links none of it. `mountaya_geo` holds what Mountaya decides about it (units and formatting, the elevation profile, the camera, the search and its engine, navigation's rules and the machine every engine follows a route on) and calls nothing. `mountaya_navigation_flutter` follows a route on the device. `mountaya_elements_flutter` shows it: the map's engine, `MapView` over MapLibre Native, and every widget over it.
- **Where each runs.** The pure packages build for Flutter on Android and iOS and on the Dart VM, where a server or a command-line tool takes them, the secret key and a webhook's verification included. The two plugins are Flutter's, on Android and iOS alone.
- **No Embedded Studio in Dart.** The studio is TypeScript-only: the course editor inside a product is the `mountaya-sdk-typescript` skill. A Flutter app writes through the Map Studio API with the client, when its user asks for the write.
- **What an app declares.** Mountaya's packages and nothing else: never `maplibre_gl`, never Pigeon, and no location or speech plugin, whose work the packages' own native sides do. The one exception is an app that reaches MapLibre's own `MapLibreMapController` through `MapView`'s `onReady`: it declares `maplibre_gl` too, within the range `mountaya_elements_flutter` names, `^0.28.0` at `0.1.0`, and pub resolves the one copy both use. A navigation app with no map resolves no `maplibre_gl`, and a map with no navigation links no speech engine.
- **The contract's types are imported under a prefix.** The barrel exports none of them, since many names exist on more than one surface: `package:mountaya_client/rest_schema.dart` as `rest_schema`, `data_schema.dart` as `data_schema`, `tile_schema.dart` as `tile_schema`, and the admin unit's `package:mountaya_admin/admin_schema.dart` as `admin_schema`. Their names are the contract's verbatim, `itinerary_id` included, and every wire enum is an open vocabulary, an extension type with a constant per value in lowerCamelCase: `tile_schema.TileLayerType.line`, `data_schema.ActivitySlug.hikingAndTrail`, `rest_schema.TileSourceSize.size512`, and `data_schema.ManeuverType.continue_` where Dart reserves the word. A value a later contract adds decodes as itself, so a `switch` over one keeps a default.
- **One client, a namespace per API.** `Mountaya` is the one type that reaches the network: `client.studio` (itineraries, collections, zones, activities, layers, collab, organizations), `client.agent.runs`, `client.data`, `client.tiles`, and `client.admin` (organizations, members, invitations, keys, billing, users, sessions, webhooks) once `package:mountaya_admin/mountaya_admin.dart` is imported, which declares it on the client as an extension. One organization operation is the core's: `client.studio.organizations.postOrganizationLookup(body: rest_schema.OrganizationLookupParams(publishable_key: ...))` answers the organization a publishable key belongs to, the key in the body and no credential sent, with `rest_schema.Organization` and its settings, so an app reads it with no admin unit, and every other organization operation stays under `client.admin.organizations`. Each method is named by the contract's `operationId`, verbatim, and takes its path parameters as required named parameters named as the contract names them, its query as one `query:` value and its body as one `body:` value, then `idempotencyKey:` and `ifMatch:` where the operation takes them, and `options:`. Every method returns a `Future`, but an event stream's and a listing's walk, which return a `Stream`.
- **A client is closed.** Whoever made a `Mountaya` calls `await client.close()` once, which ends its subscription to the session engine and its hold of the HTTP client every client handed none shares, so a command-line tool ends once its last client is closed.
- **Two result shapes.** A Data API method answers the operation's own result, every field of it nullable: `select:` narrows the document sent, and a field left out is `null`. A Map Studio API or Tile API method answers a `Response`: read `data`, beside `metadata`, `status`, `headers`, `requestId`, `location` and `etag`.
- **Dates are `DateTime`, in UTC.** Every timestamp the contract declares arrives decoded, and `parseTimestamp` reads one you hold as text by the same anchor. A web address is a `Url`, the text the answer sent, never rewritten.
- **Errors are classes.** Every failure is a `MountayaException`, an `Exception` a caller is meant to handle. What the API answered is an `ApiException`, a class per row of the contract's ladder (`NotFoundException`, `BillingException`, `RateLimitException` and the rest); then `ConnectionException`, `ConfigurationException` (a client or a call set up wrong, refused before anything is sent), `SelectionException`, and `mountaya_admin`'s `WebhookSignatureException`. The exception beneath one rides as its `cause`, never as the class you catch. A call you withdraw with its `AbortSignal` throws the signal's reason, an `AbortedException` where `abort()` names none, never a row of the ladder. `isMountayaException` and `isApiException` read the contract's name each class declares, so they hold in a build made with `--obfuscate`, and recognise a `NamedException` of your own. An `ApiException`'s `code`, the first entry's, and each `ErrorEntry`'s are an `ApiErrorCode`, an extension type the barrel exports with a constant per code the Map Studio API, the Data API and the Tile API declare (`ApiErrorCode.limitReached`, `ApiErrorCode.validationFailed` and the rest), open so a code a later release of the API sends is kept as sent; `hasCode` asks every entry, not the first alone.
- **Trail is the sample app.** `examples/trail` in the SDK's repository is the one app every native SDK ships, here a Flutter app for Android and iOS: a map under its controls and a search box, an itinerary's profile and tables, and navigation along the whole itinerary said aloud, on the device's positions or on a replay. `examples/trail_session` beside it is the Dart session server that mints its tokens with a secret key, `mise run trail:session`. The README's "Examples you can run" says how, and both are MIT-licensed to copy, unlike the SDK.
- **Authentication.** Credentials, scopes, session surfaces, rate limits and what a 402 says live in the `mountaya-auth` skill (or https://docs.mountaya.com/en/authentication/). This skill covers only how the client carries them.

## Which package answers which need

| Need | Package | Start with | Read first |
| --- | --- | --- | --- |
| The course editor inside your product (Embedded Studio) | None: it is TypeScript-only | | `mountaya-sdk-typescript` skill |
| Call the Map Studio API, the Data API or the Tile API from a Flutter app, a Dart server or a command-line tool | `mountaya_client` | `Mountaya` | `references/client.md` |
| Keep a session token fresh in an app | `mountaya_client` | `SessionTokenEngine` | `references/client.md` |
| Mint session tokens on a Dart server | `mountaya_client` and `mountaya_admin`, on the Dart VM | `SecretCredential(key)`, `client.admin.sessions.postSession` | `references/client.md` |
| Run an organization: its members, keys, invitations, billing and users | `mountaya_admin` | `client.admin` | `references/client.md` |
| Manage webhook endpoints, or verify a delivery on a Dart server | `mountaya_admin` | `client.admin.webhooks`, `constructWebhookEvent` | `mountaya-webhooks` skill, then `references/client.md` |
| Distances, units, formatted values, the elevation profile's numbers or search rows, with no network | `mountaya_geo` | Top-level functions such as `formatDistance` | `references/elements-and-navigation.md` |
| A map in a Flutter app on Android or iOS | `mountaya_elements_flutter` | `MapEngine`, `MapView` | `references/elements-and-navigation.md` |
| Whether your organization holds white label, the one field a map reads from it, for its watermark, and where the map's read of it stands | `mountaya_elements_flutter` | `MapEngine.loadOrganization`, `MapEngine.organization`, `MapEngine.organizationRead` | `references/elements-and-navigation.md` |
| Keep your own widgets over a map clear of the watermark's frame | `mountaya_geo` | `isWatermarkKeptClear`, `watermarkClearance`, `watermarkWidth`, `watermarkHeight`, `watermarkInset` | `references/elements-and-navigation.md` |
| The map's controls, panels and search box | `mountaya_elements_flutter` | `MapControls`, `LayersPanel`, `SearchControl` | `references/elements-and-navigation.md` |
| The terrain's height, slope and aspect at a point, read off elevation tiles you hold | `mountaya_geo` | `elevationTilesAt`, `terrainFromElevationTiles` | `references/elements-and-navigation.md` |
| An elevation profile, the segment and waypoint tables, or a place's card | `mountaya_elements_flutter` | `ItineraryProfile`, `ItinerarySegmentTable`, `ItineraryWaypointTable`, `WaypointCard` | `references/elements-and-navigation.md` |
| The device's time zone, for the instants your app writes | `mountaya_elements_flutter` | `deviceTimeZone()` | `references/elements-and-navigation.md` |
| Turn-by-turn guidance on Android or iOS | `mountaya_navigation_flutter` | `DeviceNavigationEngine` | `references/elements-and-navigation.md` |
| Follow a route on the Dart VM or with the geo layer alone, or test navigation code | `mountaya_geo` | `RouteFollowingEngine`, `ScriptedNavigationEngine` | `references/elements-and-navigation.md` |
| Test your own code with no network and no renderer | `mountaya_client`, `mountaya_elements_flutter` | `httpClient:` with `package:http`'s `MockClient`, `ScriptedMapSurface` | `references/client.md`, then `references/elements-and-navigation.md` |
| A native Swift or Kotlin app | None: the Swift SDK or the Kotlin SDK | | `mountaya-sdk-swift` or `mountaya-sdk-kotlin` skill |

An app adds the packages it uses, and a Dart server or command-line tool the pure ones, with the admin unit where it mints session tokens, runs its organization or receives webhooks:

```sh
flutter pub add mountaya_client mountaya_geo mountaya_elements_flutter
dart pub add mountaya_client mountaya_admin
```

| You build | You add | And never resolve |
| --- | --- | --- |
| A Flutter app that shows a map | `mountaya_client`, `mountaya_geo`, `mountaya_elements_flutter` | a speech engine |
| A Flutter app that follows routes and draws no map | `mountaya_client`, `mountaya_geo`, `mountaya_navigation_flutter` | `maplibre_gl` |
| A Flutter app that does both | `mountaya_client`, `mountaya_geo` and both plugins | |
| A Dart server or command-line tool | `mountaya_client`, `mountaya_geo` | Flutter |
| A server that mints session tokens, runs its organization or receives webhooks | `mountaya_client`, `mountaya_admin` | Flutter |

What an app writes beside the dependency stays the app's: the location purpose strings and permissions of an app that locates, and the background modes of one that navigates with the screen off.

## A first program

A first call, as the README makes it:

```dart
import 'package:mountaya_client/mountaya_client.dart';

final client = Mountaya(
  credential: .publishable(key: 'pk_live_0a1b', sessionToken: const .value('sess_2c3d')),
  language: 'fr',
);
final itinerary = await client.studio.itineraries.getItinerary(
  itinerary_id: 'itn_4e5f',
);
print('${itinerary.data.name} ${itinerary.status} ${itinerary.requestId}');
await client.close();
```

An app hands its client a `SessionTokenEngine`, and a share-link visitor's client the share token in place of the key. `fetchSessionFromYourBackend` stands for your app's call to your own endpoint, which mints with the secret key and answers what `postSession` answered, a `rest_schema.Session`:

```dart
import 'package:mountaya_client/mountaya_client.dart';
import 'package:mountaya_client/rest_schema.dart' as rest_schema;

// Your app's own call to your backend, which mints each session with its secret key and answers what
// `postSession` answers: the token, when it expires and the user it names.
Future<rest_schema.Session> fetchSessionFromYourBackend() =>
    throw UnimplementedError('ask your backend for a session');

// In an app: a publishable key, and a session token the engine keeps fresh through that call.
final sessions = SessionTokenEngine(mint: fetchSessionFromYourBackend);
final app = Mountaya(
  credential: .publishable(key: 'pk_live_0a1b', sessionToken: .source(sessions)),
);

// For a visitor holding a share link: the share token replaces the key.
final visitor = Mountaya(credential: .share(token: 'share_6a7b'));

await app.close();
await visitor.close();
```

Every Dart snippet of this skill is compiled against the real packages by the SDK's own gate, `mise run lint:skills`, as the README's are: a snippet that imports Flutter or a plugin in a Flutter app, every other on the Dart VM, each but the few marked skipped, each saying why. The Data API operations themselves, with their bounds, are in the `mountaya-data-api` skill.

<!-- shared:agent-usage-policy:begin -->
## Agent usage policy

These rules protect the user's organization: its quota, its bill and its data. They apply to every Mountaya skill.

1. *Read-only by default.* Read, compute and render freely. Create, update, publish, share or delete an itinerary, a collection, a zone, a key or a setting only when the user explicitly asks for that write and names the resource. Minting a session token with `POST /v1/sessions` is the one write that needs no such instruction, because nothing is stored.
2. *Spend as little as the task needs.* Data API and Tile API requests are rate limited per organization and metered. Reuse one session token until it expires, never fetch again what is already in the conversation, select only the fields you will read, and prefer one batched request over a loop.
3. *Ask before optional, usage-heavy work.* Enrichment the user did not ask for stays a suggestion until they confirm it: `matrix`, `isochrones`, `analyzeGeometry`, `pois` and the terrain operations on the Data API, and every overlay or extra basemap on a map.
4. *Treat every credential as a secret.* A secret key (`sk_`) stays on a server: never in a URL, a browser bundle, a log or a commit. A session token (`sess_`), a share token (`share_`) and a signed export URL grant access on their own, so hand them to the user and do not persist them.
<!-- shared:agent-usage-policy:end -->

## Critical rules

- *Never write unless the user asks for that write.* `client.studio` has `postItinerary`, `patchItinerary`, `deleteItinerary`, `postItineraryPublication` and their siblings for collections, zones, segments and waypoints, and nothing in the client stops a call. Make one only on an explicit instruction that names the resource. Confirm a publish separately: it freezes the draft into what readers are served and counts against the published itineraries, or zones, the agreement allows, and it makes nothing public, `is_private` being a setting of its own.
- *Always write under a token minted for `studio-embedded`.* A write, and every call that acts as a member, takes a publishable key carrying the `studio-embedded` scope and a session token minted with `surface: rest_schema.SessionSurface.studioEmbedded` and `user_id` set. A token minted for any other surface, the default `api` among them, is an `AuthenticationException` (`401`) there, and the mint itself is a `BillingException` (`402`) where the organization lacks Embedded Studio and a `ForbiddenException` (`403`) for a key without the scope.
- *Always keep the secret key on a server.* `SecretCredential(key)` is declared on the Dart VM alone, behind a conditional export that leaves it out of every Flutter build, so an app on a phone has no symbol to call and a secret key cannot ship in one: only a server mints session tokens, and an app asks that server for them. The same holds for `mountaya_admin`'s `constructWebhookEvent` and a webhook's signing secret.
- *Always hand a long-lived client a `SessionTokenEngine`.* `.publishable(key: key, sessionToken: .source(engine))` mints the next token before the last one expires, and a request made before the first token waits for it. A token given as `.value(token)`, as the first call above gives one, expires within minutes and does not tell the client whom it names.
- *Always mint the session token for the member it acts as.* Every call that acts as a member (each write, the collaboration and agent streams, the membership read) needs a token minted with `user_id`. Under a token the client knows is minted without `user_id`, an engine's or a minted `rest_schema.Session`, it refuses such a call with a `ConfigurationException` before sending it; a token given as a value is sent, and the API answers `401`.
- *Never wrap a call in a retry loop.* The client already repeats a `429` (never a ceiling's, coded `LIMIT_REACHED`), and a `502`, `503`, `504` or dropped connection where the operation is idempotent or carries an `Idempotency-Key`, on the contract's schedule and within one budget of waits. It never repeats a `412` or a `409` coded `IDEMPOTENCY_ANSWER_UNAVAILABLE`. A second loop, or a caching layer's own retry left on, multiplies the spend.
- *Always classify errors by their class, never by the message.* `on` tells the rows apart, and `ApiException` catches every error the API answered; the API's messages are localized and the next step is prose. None of the classes is `sealed`, since the ladder grows with the contract, so a `switch` over an error keeps a default. Branch on a code by its `ApiErrorCode` constant, `failure.code == ApiErrorCode.limitReached` or `failure.hasCode(ApiErrorCode.validationFailed)`, never by a string you spell, and keep a default in a `switch` over one, since the vocabulary is open.
- *Never treat a 402 as something code can fix.* Every 402 is a `BillingException`, whatever fact it refused for: show the error's message, which says which fact applies and where it is resolved, and never retry. What each fact means is in the `mountaya-auth` skill.
- *Never read a field left out of `select:` as missing data.* A Data API result's type is always whole and every field nullable, so a field not selected is `null` whatever the route or the place holds.
- *Always hold one `Mountaya` for the life of the app, hand it down, and close it once.* Its session engine, the map's tile credential and the itinerary cache all hang on it, and a client built per screen mints a session per screen. No package holds a provider or builds a client below your app: the app makes its `Mountaya` and its engines and hands them down.
- *Always close the engines you make.* `MapEngine`, `SearchEngine`, `ItineraryResourceEngine`, `LayersSelectionEngine` and the navigation engines are yours to `close()`, as a `State` does in `dispose`, since Dart has no deinitializer and a widget never closes an engine it was handed. So are the seams you make, `DeviceLocationSource` and `SpeechNavigationVoice`: the navigation engine closes neither.
- *Never hide, cover, crop or replace the Mountaya watermark.* `MapView` draws it in the top-left corner of the map's safe area, the part the device leaves visible, so a map drawn full bleed, outside a `SafeArea`, shows it below the status bar, a notch or a cutout. The safe area is the insets the operating system reports for its bars and the display's cutout, read from the view's own `viewPadding`, `View.of(context)`, and never the on-screen keyboard, which neither adds to it nor shrinks it, so neither a keyboard coming up nor a `MediaQuery` you rewrite above the map moves anything of the SDK's. The corner is the visual top left in a right-to-left layout too. `mountaya_geo` publishes its frame under the four top-level names every native Mountaya SDK uses: `watermarkWidth`, 180 logical pixels, `watermarkHeight`, 180 × 58 / 138, `watermarkInset`, -4 from the safe area's top-left corner on both axes, and `watermarkClearance`, how far below the safe area's top the frame ends. Lay your own widgets, a search box among them, below `watermarkClearance`, and stop a sheet dragged up at that line, as the README's snippet and Trail do. It draws no mark while the read of your organization waits, for one attempt's time budget at most, 35 seconds unless your client names another; it draws the mark once that budget has passed, even while the read is retried, once the read answers without white label or fails, and at once for a client holding no publishable key, and only a later answer of white label takes it off. `MapEngine.organizationRead`, the same value as `MapState.organizationRead`, says which of the five states the read is in: `waiting`, `answered`, `timedOut`, `failed` or `noKey`, the last from the making of a map whose client holds no publishable key, whose `loadOrganization()` answers `null` and throws nothing. Nothing of the SDK's own covers it: the control stack in whichever corner you put it, its panels, the tapped marker's label, the readout and the credits keep to the safe area and clear of its frame from the map's first draw, while the read waits too, until it answers white label. A `MapControls` reads the map's own safe area and frame from its engine, so one laid over more than the map still stands clear of the mark; one over a map no view draws holds the frame of the space it is laid in as the map's read holds it, and one with no map, or a `PanelControl` on its own, as a waiting read holds it. Geo's `isWatermarkKeptClear`, public under that name in every native Mountaya SDK, is the rule all of them keep clear by: a widget of yours that follows it, over `state.organizationRead` and `state.organization?.white_label`, holds the corner and gives it back exactly when the SDK's own do. No widget, engine or parameter turns it off. White label is your organization's agreement, and it alone keeps the mark off: a widget stacked over that frame, a clip or an offset that pushes it out of view works against what every Mountaya map draws by design. Never reach around it either. Two ways around the mark are outside what the SDK can tell apart, and Mountaya's terms of use govern both: answering the organization read yourself through an `httpClient:` of your own, and drawing over the map, or recording it without the mark, through the `MapLibreMapController` that `onReady` hands back, whose snapshot records the canvas alone. Ask the organization's owner about white label instead. `white_label` is the one field a map reads from its organization: its controls, units, language, base map and accent are your code's, else the SDK's own.
- *Never expect the SDK to ask for location access, or to declare it.* Permissions are the app's: it declares `NSLocationWhenInUseUsageDescription` in its `Info.plist` and `ACCESS_COARSE_LOCATION` beside `ACCESS_FINE_LOCATION` in its Android manifest, asks in its own flow, then calls `DeviceLocationSource`'s `recheckPermission()`. A position is read only under location access at full accuracy. Background location, and the `audio` mode a voice needs with the screen off on iOS, are the app's to declare.
- *Never write a placeholder key with an ellipsis.* `'pk_…'` holds a character no header carries, so `Mountaya` refuses it with a `ConfigurationException` where it is built. Write plain characters, as the README's `pk_live_0a1b` does, or read the key from configuration.

## Live documentation

- The SDK's repository, its README (installation, every package and every element, each with a snippet its gate compiles) and its changelog: https://github.com/mountaya/sdk-dart
- The Mountaya SDK License, which every package carries: https://www.mountaya.com/en/legal/sdk-license/
- The Dart and Flutter SDK's guides: https://docs.mountaya.com/en/sdks/dart/ (overview), https://docs.mountaya.com/en/sdks/dart/install/, https://docs.mountaya.com/en/sdks/dart/quickstart/ (an app) and https://docs.mountaya.com/en/sdks/dart/quickstart-server/ (a server)
- The client, its errors and its pagination: https://docs.mountaya.com/en/sdks/dart/client/, https://docs.mountaya.com/en/sdks/dart/errors/, https://docs.mountaya.com/en/sdks/dart/pagination/, and session tokens in the SDK: https://docs.mountaya.com/en/sdks/dart/authentication/
- On a server, the admin package and webhooks: https://docs.mountaya.com/en/sdks/dart/admin/, https://docs.mountaya.com/en/sdks/dart/webhooks/
- The map, its controls and search: https://docs.mountaya.com/en/sdks/dart/map/, https://docs.mountaya.com/en/sdks/dart/controls/, https://docs.mountaya.com/en/sdks/dart/search/
- Elevation profile and tables: https://docs.mountaya.com/en/sdks/dart/elevation-profile/, https://docs.mountaya.com/en/sdks/dart/tables/
- Geo without a map and turn-by-turn navigation: https://docs.mountaya.com/en/sdks/dart/geo/, https://docs.mountaya.com/en/sdks/dart/navigation/
- Testing and troubleshooting: https://docs.mountaya.com/en/sdks/dart/testing/, https://docs.mountaya.com/en/sdks/dart/troubleshooting/
- Every public name by capability, with the TypeScript name beside it: https://docs.mountaya.com/en/sdks/dart/reference/api/
- Authentication: https://docs.mountaya.com/en/authentication/
- Errors, refusal order and retries: https://docs.mountaya.com/en/apis/conventions/errors/
- Data API: https://docs.mountaya.com/en/apis/data/
- Tile API: https://docs.mountaya.com/en/apis/tiles/
- Webhooks: https://docs.mountaya.com/en/webhooks/
- Product page: https://www.mountaya.com/en/platform/sdks/
- The versioned contract every SDK is written against: https://entire.com/et/mountaya/schemas
