---
name: mountaya-sdk-kotlin
description: >-
  Mountaya SDKs & Elements for Kotlin: the sdk-kotlin modules mountaya-client,
  mountaya-admin, mountaya-geo, mountaya-navigation and mountaya-elements,
  published to Maven Central under com.mountaya. Use when adding a module to an
  Android, Kotlin Multiplatform or JVM build, choosing which module answers a
  need, calling the Map Studio API, the Data API or the Tile API through the
  Mountaya client, keeping a session token fresh with SessionTokenEngine,
  handling MountayaException and its subclasses, minting a session token,
  running an organization or verifying a webhook on a JVM server through
  mountaya-admin, showing a map with MapEngine and the MapView composable,
  its watermark and its readout, adding MapControls, SearchControl, an
  ItineraryProfile or the itinerary tables, reading the terrain off the
  elevation tiles, or navigating with DeviceNavigationEngine on Android.
---

# Mountaya SDKs & Elements for Kotlin

Five Gradle modules released together: a typed client for every Mountaya API, its admin unit for the servers that run an organization, the rules Mountaya decides by, navigation on an Android device, and the map with its elements in Jetpack Compose.

## Pinned facts

- **Install.** From Maven Central, under the `com.mountaya` namespace: `com.mountaya:mountaya-client`, `com.mountaya:mountaya-admin`, `com.mountaya:mountaya-geo`, `com.mountaya:mountaya-elements` and `com.mountaya:mountaya-navigation`, at one version. `0.1.0`, the first release, is the current one as of 2026-11, and every coordinate below names it. A Kotlin Multiplatform build resolves each target's variant from that one coordinate, and a build declares only the modules it uses.
- **Toolchain and targets.** A consumer compiles with Kotlin 2.4 or newer, and its jvm and Android code targets Java 17 or newer. `mountaya-client`, `mountaya-admin`, `mountaya-geo` and `mountaya-elements` are Kotlin Multiplatform, for the jvm, Android and iOS (`iosArm64` and `iosSimulatorArm64`); `mountaya-navigation` is Android's alone. As a snapshot of `0.1.0` taken 2026-11, the Android modules run from API level 24 and ask an app to compile against API level 37 or newer. The modules' published metadata is the authority.
- **One package per module.** Every public name of a module is in the one package named after it, `com.mountaya.client`, `com.mountaya.admin`, `com.mountaya.geo`, `com.mountaya.elements` or `com.mountaya.navigation`, and the types printed from the contract sit beside the client's, the admin unit's and Geo's, in `com.mountaya.client.generated` (`RestSchema`, `DataSchema`, `TileSchema`, `SCHEMA_VERSION` and `MODEL_DIGEST`, the contract tag and the digest of the exact model the client was printed from), `com.mountaya.admin.generated` (`AdminSchema`, `WebhookEvent`) and `com.mountaya.geo.generated` (`ElementTokens`).
- **Five questions, five modules.** `mountaya-client` gets Mountaya data. `mountaya-admin` runs an organization from a server: its session tokens' mint, its keys, members, invitations, billing and webhook endpoints, and the verification of a webhook delivery; an app that draws a map, edits an itinerary or queries the Data API leaves it out. `mountaya-geo` holds what Mountaya decides about it (units and formatting, the elevation profile, the camera, the search and its engine, navigation's rules) and calls nothing. `mountaya-navigation` follows a route on an Android device. `mountaya-elements` shows it: a map engine on every target, and on Android the map and the composables over it.
- **No Embedded Studio in Kotlin.** The studio is TypeScript-only: the course editor inside a product is the `mountaya-sdk-typescript` skill. A Kotlin app writes through the Map Studio API with the client, when its user asks for the write.
- **Android draws, every target computes.** The map view, its controls, panels, search box and data views, and the navigation engine are Android's. On iOS, a Kotlin Multiplatform app's shared code takes the client, the geo layer and `MapEngine` from here, and its screens take the map view and the navigation engine from the Swift SDK (`mountaya-sdk-swift` skill), over a Swift `Mountaya` of their own for the map's credentials.
- **What a build declares.** Mountaya modules alone, never MapLibre: `mountaya-elements` brings MapLibre and Compose's UI, and exposes MapLibre for `MapView`'s `onReady`. An Android app that shows the map applies the Compose compiler, as every Compose app does. An app that navigates adds `mountaya-navigation` and no build setting of its own: navigation links no third-party library.
- **One client, a namespace per API.** `Mountaya` is the one type that reaches the network: `client.studio`, `client.agent.runs`, `client.data` and `client.tiles`, and `client.admin` once `com.mountaya.admin.admin` is imported from `mountaya-admin`, its types in `AdminSchema` beside the core's `RestSchema`. One organization operation is the core's: `client.studio.organizations.postOrganizationLookup(RestSchema.OrganizationLookupParams(publishable_key = ...))` answers the organization a publishable key belongs to, the key in the body and no credential sent, as a `RestSchema.Organization` with its settings, so an app reads it with no admin unit, and every other organization operation stays under `client.admin.organizations`. Each method is named by the contract's `operationId`, verbatim, and takes its path parameters by name, its required query parameters after them and its body as one `body` value; every optional query parameter, the `Idempotency-Key` and the `If-Match` are set in its trailing builder. Every method suspends but a stream's and a listing's walk, which return a cold `Flow`, and every one takes `options`.
- **A client is closed.** `Mountaya` is `AutoCloseable`, and until it is closed it collects the session engine its credential carries. Hold one for the life of the app, and `close()` it when the app is done with it.
- **Two result shapes.** A Data API method answers the operation's own result, every field of it nullable: `select` narrows the document sent, and a field left out is `null`. A Map Studio API or Tile API method answers a `Response`: read `data`, beside `metadata`, `status`, `requestId`, `location` and `etag`.
- **Dates are `kotlin.time.Instant`.** Every timestamp the contract declares arrives decoded, and `parseTimestamp` reads one you hold as text, a value your app stored, by the same anchor: the instant it names, or null for a date alone or a time with no zone.
- **An enum is open, and a member is spelled by its words.** A wire enum is a value class over the wire's value, so a value a newer server sends decodes as itself and a `when` over one ends in `else`. A member is its words in UpperCamelCase, its type's name left off, as Compose spells `TextAlign.Center`: `TileSchema.TileLayerType.Line`, `DataSchema.ActivitySlug.HikingAndTrail`, `RestSchema.ElevationTileSize.Size512`. A sort the contract writes inline is spelled by the words its model gives each member, `-updated_at` being `GetItinerariesSort.UpdatedAtDescending`.
- **Errors are classes.** Every failure is a `MountayaException`. What the API answered is an `ApiException`, a subclass per row of the contract's ladder (`NotFoundException`, `BillingException`, `RateLimitException` and the rest); then `ConnectionException`, `ConfigurationException` (a client or a call set up wrong, refused before anything is sent), `SelectionException`, and `mountaya-admin`'s `WebhookSignatureException`. The failure beneath one, the exchange's own or the decoder's, rides as its `cause`, never as the class you catch, and the decoder's holds no byte of the answer. A cancelled coroutine throws its `CancellationException` as it is. An error's message ends on the next step its status names. A class of your own that declares the contract's name of an error, `NamedException`, is recognised by `isMountayaException` and `isApiException` as the client's own classes are. An `ApiException`'s `code`, the first entry's, and each `ErrorEntry`'s are an `ApiErrorCode`, a value class in `com.mountaya.client.generated` with a constant per code the Map Studio API, the Data API and the Tile API declare (`ApiErrorCode.LimitReached`, `ApiErrorCode.ValidationFailed` and the rest), open so a code a later release of the API sends is kept as sent; `hasCode` asks every entry, not the first alone.
- **Trail is the sample app to copy from.** `examples/trail` in the SDK's repository is the one app every native SDK ships, here an Android app over the modules an app declares: a map under its controls and a search box, an itinerary's profile and tables, and a navigation along the whole itinerary, beside the session server that mints its tokens with a secret key. The README's "Examples you can run" says how to run it, and its code is MIT licensed, unlike the SDK's.
- **Authentication.** Credentials, scopes, session surfaces, rate limits and what a 402 says live in the `mountaya-auth` skill (or https://docs.mountaya.com/en/authentication/). This skill covers only how the client carries them.

## Which module answers which need

| Need | Module | Start with | Read first |
| --- | --- | --- | --- |
| The course editor inside your product (Embedded Studio) | None: it is TypeScript-only | | `mountaya-sdk-typescript` skill |
| Call the Map Studio API, the Data API or the Tile API from an Android app, shared Kotlin code or a JVM server | `mountaya-client` | `Mountaya` | `references/client.md` |
| Keep a session token fresh in an app | `mountaya-client` | `SessionTokenEngine` | `references/client.md` |
| Mint session tokens on a JVM server | `mountaya-client` and `mountaya-admin`, on the jvm | `Credential.Secret(key)`, `client.admin.sessions.postSession` | `references/client.md` |
| Run an organization: its members, keys, invitations, billing and users | `mountaya-admin` | `client.admin` | `references/client.md` |
| Manage webhook endpoints, or verify a delivery on a JVM server | `mountaya-admin` | `client.admin.webhooks`, `constructWebhookEvent` | `mountaya-webhooks` skill, then `references/client.md` |
| Distances, units, formatted values, the elevation profile's numbers or search rows, with no network | `mountaya-geo` | Top-level functions such as `formatDistance` | `references/elements-and-navigation.md` |
| A map in a Compose app on Android | `mountaya-elements` | `MapEngine`, `MapView` | `references/elements-and-navigation.md` |
| Whether your organization holds white label, the one field a map reads from it, for its watermark, and where the map's read of it stands | `mountaya-elements` | `MapEngine.loadOrganization`, `MapEngine.organization`, `MapEngine.organizationRead` | `references/elements-and-navigation.md` |
| Keep your own composables over a map clear of the watermark's frame | `mountaya-geo` | `isWatermarkKeptClear`, `watermarkClearance`, `watermarkWidth`, `watermarkHeight`, `watermarkInset` | `references/elements-and-navigation.md` |
| The map's controls, panels and search box | `mountaya-elements`, on Android | `MapControls`, `LayersPanel`, `SearchControl` | `references/elements-and-navigation.md` |
| The terrain's height, slope and aspect at a point, read off elevation tiles you hold | `mountaya-geo` | `elevationTilesAt`, `terrainFromElevationTiles` | `references/elements-and-navigation.md` |
| An elevation profile, the segment and waypoint tables, or a place's card | `mountaya-elements`, on Android | `ItineraryProfile`, `ItinerarySegmentTable`, `ItineraryWaypointTable`, `WaypointCard` | `references/elements-and-navigation.md` |
| A map's state in shared code, on iOS, on a desktop or on a server, drawn by your own views | `mountaya-elements` | `MapEngine` | `references/elements-and-navigation.md` |
| Turn-by-turn guidance on Android | `mountaya-navigation` | `DeviceNavigationEngine` | `references/elements-and-navigation.md` |
| Follow a route on the jvm or in shared code, or test navigation code | `mountaya-geo` | `RouteFollowingEngine`, `ScriptedNavigationEngine` | `references/elements-and-navigation.md` |
| Test your own code with no network and no renderer | `mountaya-client`, `mountaya-elements` | An `HttpExchange` of your own, `ScriptedMapSurface` | `references/client.md`, then `references/elements-and-navigation.md` |
| A Flutter app on Android or iOS | None: the Dart SDK, whose packages are Flutter's own | | `mountaya-sdk-dart` skill |

The modules' coordinates, as the README writes them, with `mavenCentral()` among the build's repositories; a Kotlin Multiplatform build lists them in `commonMain`'s dependencies:

<!-- kotlin:skip a build script, as the README's install lines are -->
```kotlin
implementation("com.mountaya:mountaya-client:0.1.0")
implementation("com.mountaya:mountaya-geo:0.1.0")
implementation("com.mountaya:mountaya-elements:0.1.0")
```

A server, or an app that manages its organization, adds the admin unit, which brings `mountaya-client` with it:

<!-- kotlin:skip a build script, as the README's install lines are -->
```kotlin
implementation("com.mountaya:mountaya-admin:0.1.0")
```

An Android app that navigates adds `mountaya-navigation` to its Android dependencies, and no build setting of its own:

<!-- kotlin:skip a build script, as the README's install lines are -->
```kotlin
implementation("com.mountaya:mountaya-navigation:0.1.0")
```

## A first program

A first call, as the README makes it:

```kotlin
import com.mountaya.client.Credential
import com.mountaya.client.Mountaya
import com.mountaya.client.SessionToken

val client =
    Mountaya(
        credential = Credential.Publishable("pk_live_0a1b", SessionToken.Value("sess_2c3d")),
        language = "fr",
    )
val itinerary = client.studio.itineraries.getItinerary("itn_4e5f")
println("${itinerary.data.name} ${itinerary.status} ${itinerary.requestId}")
client.close()
```

An app hands its client a `SessionTokenEngine` running in its own scope, and a share-link visitor's client the share token in place of the key. `applicationScope` stands for your app's own scope, and `fetchSessionFromYourBackend()` for your app's call to your own endpoint, which mints with the secret key and answers what `postSession` answered, a `RestSchema.Session`:

```kotlin
import com.mountaya.client.Credential
import com.mountaya.client.Mountaya
import com.mountaya.client.SessionToken
import com.mountaya.client.SessionTokenEngine

// In an app: a publishable key, and a session token your own backend mints with its secret key.
val engine = SessionTokenEngine(applicationScope, mint = { fetchSessionFromYourBackend() })
val app = Mountaya(Credential.Publishable("pk_live_0a1b", SessionToken.Source(engine)))

// For a visitor holding a share link: the share token replaces the key.
val visitor = Mountaya(Credential.Share("share_6a7b"))

app.close()
visitor.close()
```

Every Kotlin snippet of this skill is compiled against the modules by the SDK's own build, as the README's are, but for the few marked skipped, each saying why. The Data API operations themselves, with their bounds, are in the `mountaya-data-api` skill.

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
- *Always write under a token minted for `studio-embedded`.* A write, and every call that acts as a member, takes a publishable key carrying the `studio-embedded` scope and a session token minted with `surface = RestSchema.SessionSurface.StudioEmbedded` and `user_id` set. A token minted for any other surface, the default `api` among them, is an `AuthenticationException` (`401`) there, and the mint itself is a `BillingException` (`402`) where the organization lacks Embedded Studio and a `ForbiddenException` (`403`) for a key without the scope.
- *Always keep the secret key on a server.* `Credential(secretKey = ...)` and `Credential.Secret(key)` are declared on the jvm alone, so an Android or iOS build has no symbol to call, but a JVM desktop app can still build one: only a server mints session tokens, and an app asks that server for them. The same holds for `mountaya-admin`'s `constructWebhookEvent` and a webhook's signing secret.
- *Always hand a long-lived client a `SessionTokenEngine`.* `Credential.Publishable(key, SessionToken.Source(engine))` mints the next token before the last one expires, in the scope you give the engine, and a request made before the first token waits for it. A `SessionToken.Value`, as the first call above passes one, expires within minutes and does not tell the client whom it names.
- *Always mint the session token for the member it acts as.* Every call that acts as a member (each write, the collaboration and agent streams, the membership read) needs a token minted with `user_id`. Under a token the client knows is minted without `user_id`, an engine's or a minted `RestSchema.Session`, it refuses such a call with `ConfigurationException` before sending it; a token given as a value is sent, and the API answers `401`.
- *Never wrap a call in a retry loop.* The client already repeats a `429` (never a ceiling's, coded `LIMIT_REACHED`), and a `502`, `503`, `504` or dropped connection where the operation is idempotent or carries an `Idempotency-Key`, on the contract's schedule and within one budget of waits. It never repeats a `412` or a `409` coded `IDEMPOTENCY_ANSWER_UNAVAILABLE`. A second loop, or a caching layer's own retry left on, multiplies the spend.
- *Always classify errors by their class, never by the message.* `is` and `catch` tell the rows apart; the API's messages are localized and the next step is prose. The ladder grows with the contract, so a `when` over an error keeps an `else`. Branch on a code by its `ApiErrorCode` constant, `failure.code == ApiErrorCode.LimitReached` or `failure.hasCode(ApiErrorCode.ValidationFailed)`, never by a string you spell, and keep an `else` in a `when` over one, since the vocabulary is open.
- *Never treat a 402 as something code can fix.* Every 402 is a `BillingException`, whatever fact it refused for: show the error's message, which says which fact applies and where it is resolved, and never retry. What each fact means is in the `mountaya-auth` skill.
- *Never read a field left out of `select` as missing data.* A Data API result's type is always whole and every field nullable, so a field not selected is `null` whatever the route or the place holds.
- *Always hold one `Mountaya` for the life of the app, hand it down, and close it once.* Its session engine, the map's tile credential and the itinerary cache all hang on it, and a client built per screen mints a session per screen.
- *Always drive an engine from one thread, on your own scope.* An engine reports its state as a `StateFlow` and has each command's effect before the command returns, so call it from the thread its scope runs on (`viewModelScope` or `lifecycleScope`, the main thread). Close an engine you let go of, as a composable's `DisposableEffect` closes it.
- *Never hide, cover, crop or replace the Mountaya watermark.* `MapView` draws it in the top-left corner of the map's safe area, the part of the map the window's own root insets leave visible, which no `consumeWindowInsets` of your layout rewrites: the system bars and a display cutout, and never the on-screen keyboard, which neither adds to it nor shrinks it, so a map drawn edge to edge, as an app targeting API 35 is by default, shows it below the status bar and any display cutout, and at the reader's top left in a layout that runs right to left too. `mountaya-geo` publishes its frame under the four top-level names every native Mountaya SDK uses: `watermarkWidth`, 180 dp, `watermarkHeight`, 180 × 58 / 138 dp, `watermarkInset`, -4 dp from the safe area's top-left corner on both axes, and `watermarkClearance`, how far below the safe area's top the frame ends. Lay your own composables, a search box among them, below `watermarkClearance`, and stop a sheet dragged up at that line, as Trail does. It draws no mark while the read of your organization waits, for one attempt's time budget at most, 35 seconds unless your client names another; it draws the mark once that budget has passed, even while the read is retried, once the read answers without white label or fails, and at once for a client holding no publishable key, and only a later answer of white label takes it off. `map.organizationRead` says which of the five states the read is in: `Waiting`, `Answered(whiteLabel)`, `Failed`, `TimedOut` or `NoKey`, the last from the making of a map whose client holds no publishable key, whose `loadOrganization()` answers null and never throws. Nothing of the SDK's own covers it: the control stack in whichever corner you put it, its panels, the tapped marker's label and the readout keep to the safe area and clear of its frame from the map's first draw, while the read waits too, until it answers white label. A `MapControls` reads the map's own safe area and frame from its engine, so one laid over more than the map still stands clear of the mark; one over a map no view draws holds the frame of the space it is laid in as the map's read holds it, and one with no map, or a `PanelControl` in no stack, as a waiting read holds it. Geo's `isWatermarkKeptClear(read)`, public under that name in every native Mountaya SDK, is the rule all of them keep clear by: a composable of yours that follows it over `map.organizationRead.value` holds the corner and gives it back exactly when the SDK's own do. No composable, modifier, engine or argument turns it off. White label is your organization's agreement, and it alone keeps the mark off: a composable laid over that frame, a clip or an offset that pushes it out of view works against what every Mountaya map draws by design. Never reach around it either. Two ways around the mark are outside what the SDK can tell apart, and Mountaya's terms of use govern both: answering the organization read yourself through an `HttpExchange` of your own, and drawing over the map, or recording it without the mark, through the `MapLibreMap` that `onReady` hands back, whose `snapshot` records the canvas alone. Ask the organization's owner about white label instead. `white_label` is the one field a map reads from its organization: its controls, units, language, base map and accent are your code's, else the SDK's own.
- *Never expect the SDK to ask for location access, or to declare it.* No module declares a location permission: your app declares `ACCESS_COARSE_LOCATION` and `ACCESS_FINE_LOCATION` in its manifest, asks for both together in its own flow, as Android 12 requires, then calls `DeviceLocationSource`'s `recheckPermission()`. A position is read under the fine one alone. Background location and the foreground service a navigation with the screen off runs in are your app's.
- *Never write a placeholder key with an ellipsis.* `"pk_…"` holds a character no header carries, so `Mountaya` refuses it with `ConfigurationException` where it is built. Write plain characters, as the README's `pk_live_0a1b` does, or read the key from configuration.

## Live documentation

- The SDK's repository, its README (installation, every module and every element, each with a snippet its build compiles) and its changelog, the address every module's published metadata names: https://github.com/mountaya/sdk-kotlin
- The Mountaya SDK License, which every module's published metadata names: https://www.mountaya.com/en/legal/sdk-license/
- The Kotlin SDK's guides: https://docs.mountaya.com/en/sdks/kotlin/ (overview), https://docs.mountaya.com/en/sdks/kotlin/install/, https://docs.mountaya.com/en/sdks/kotlin/quickstart/ (an app) and https://docs.mountaya.com/en/sdks/kotlin/quickstart-server/ (a server)
- The client, its errors and its pagination: https://docs.mountaya.com/en/sdks/kotlin/client/, https://docs.mountaya.com/en/sdks/kotlin/errors/, https://docs.mountaya.com/en/sdks/kotlin/pagination/, and session tokens in the SDK: https://docs.mountaya.com/en/sdks/kotlin/authentication/
- On a server, the admin package and webhooks: https://docs.mountaya.com/en/sdks/kotlin/admin/, https://docs.mountaya.com/en/sdks/kotlin/webhooks/
- The map, its controls and search: https://docs.mountaya.com/en/sdks/kotlin/map/, https://docs.mountaya.com/en/sdks/kotlin/controls/, https://docs.mountaya.com/en/sdks/kotlin/search/
- Elevation profile and tables: https://docs.mountaya.com/en/sdks/kotlin/elevation-profile/, https://docs.mountaya.com/en/sdks/kotlin/tables/
- Geo without a map and turn-by-turn navigation: https://docs.mountaya.com/en/sdks/kotlin/geo/, https://docs.mountaya.com/en/sdks/kotlin/navigation/
- Testing and troubleshooting: https://docs.mountaya.com/en/sdks/kotlin/testing/, https://docs.mountaya.com/en/sdks/kotlin/troubleshooting/
- Every public name by capability, with the TypeScript name beside it: https://docs.mountaya.com/en/sdks/kotlin/reference/api/
- Authentication: https://docs.mountaya.com/en/authentication/
- Errors, refusal order and retries: https://docs.mountaya.com/en/apis/conventions/errors/
- Data API: https://docs.mountaya.com/en/apis/data/
- Tile API: https://docs.mountaya.com/en/apis/tiles/
- Webhooks: https://docs.mountaya.com/en/webhooks/
- Product page: https://www.mountaya.com/en/platform/sdks/
- The versioned contract every SDK is written against: https://entire.com/et/mountaya/schemas
