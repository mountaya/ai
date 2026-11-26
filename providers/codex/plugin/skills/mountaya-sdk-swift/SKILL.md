---
name: mountaya-sdk-swift
description: >-
  Mountaya SDKs & Elements for Swift: the sdk-swift package and its five
  products, MountayaClient, MountayaAdmin, MountayaGeo, MountayaNavigation and
  MountayaElements. Use when adding the package with SwiftPM or Xcode, turning
  on its Elements trait, choosing which product answers a need, calling the
  Map Studio API, the Data API or the Tile API through the Mountaya client,
  keeping a session token fresh with SessionTokenEngine, handling
  MountayaError, minting a session token, running an organization or
  verifying a webhook on a Swift server with MountayaAdmin, showing a map with
  MapEngine and MapView, its watermark and its readout, adding MapControls,
  SearchControl, an ItineraryProfile or the itinerary tables, reading the
  terrain off the elevation tiles, or navigating with DeviceNavigationEngine.
---

# Mountaya SDKs & Elements for Swift

One Swift package with five products: a typed client for every Mountaya API, the admin unit a server adds to it, the rules Mountaya decides by, navigation on the device, and the map with its elements in SwiftUI.

## Pinned facts

- **Install.** One package, `https://github.com/mountaya/sdk-swift`, a public read-only mirror SwiftPM resolves. Each release is a tag there: `0.1.0`, the first, is the current one as of 2026-11, the one the package's line below depends `from:`. Its five products, `MountayaClient`, `MountayaAdmin`, `MountayaGeo`, `MountayaNavigation` and `MountayaElements`, are released together at one version, and a target links only the products it names. `MountayaAdmin` is optional: a server or an admin tool names it beside `MountayaClient`, and an app that shows a map, reads data or navigates never does.
- **Toolchain and platforms.** The manifest's tools version is 6.2.3, so a build needs Swift 6.2.3 or newer. As a snapshot of `0.1.0` taken 2026-11, the package's floors are iOS and Mac Catalyst 17, macOS 14, tvOS 17, watchOS 10 and visionOS 1, the releases Observation arrived in, and the client, the admin unit, the geo layer and the navigation engine build on Linux too. `Package.swift` is the authority, the README's floors table under Install its one copy, and SwiftPM names any floor a target falls short of.
- **Five questions, five products.** `MountayaClient` gets Mountaya data. `MountayaAdmin` runs an organization, mints a session token and receives a webhook, on a server or in an admin tool. `MountayaGeo` holds what Mountaya decides about it (units and formatting, the elevation profile, the camera, search rows, navigation's rules) and calls nothing. `MountayaNavigation` follows a route on the device. `MountayaElements` shows it: a map engine that builds on every platform, and SwiftUI views for iPhone and iPad.
- **No Embedded Studio in Swift.** The studio is TypeScript-only: the course editor inside a product is the `mountaya-sdk-typescript` skill. A Swift app writes through the Map Studio API with the client, when its user asks for the write.
- **One package trait, off by default.** `Elements` links MapLibre Native for `MapView` and every view drawn over it, compiled only into an iOS build with the trait on: it runs in an iPhone or iPad app, on a Mac or a Vision Pro too when such an app runs there, and never in a native macOS, Mac Catalyst, tvOS, watchOS or visionOS target. Without the trait, or on another platform, the compiler refuses `MapView` with a message saying what to turn on. `MountayaNavigation` takes no trait: it links nothing beyond the platform's own frameworks, and `DeviceNavigationEngine` builds wherever the package does. An app declares MapLibre itself only to reach the `MLNMapView` that `MapView`'s `onReady` hands back.
- **One client, a namespace per API.** `Mountaya` is the one type that reaches the network: `client.studio` (itineraries, collections, zones, activities, layers, collab, organizations), `client.agent.runs`, `client.data`, `client.tiles`, and `client.admin` (organizations, keys, members, invitations, billing, users, webhooks, sessions) once `import MountayaAdmin` declares it on the client. The admin unit's own types are `AdminSchema`'s; a type of the core it carries stays in `RestSchema`. One organization operation is the core's: `client.studio.organizations.postOrganizationLookup(body: RestSchema.OrganizationLookupParams(publishable_key: ...))` answers the organization a publishable key belongs to, the key in the body and no credential sent, as a `RestSchema.Organization` with its settings, so an app reads it with no admin unit, and every other organization operation stays under `client.admin.organizations`. Each method is named by the contract's `operationId`, verbatim, is `async throws`, and takes its path parameters by name, its query as `query:`, its body as `body:` and, last, `options:`. A listing's walk, `walk` before its name, is synchronous and asks for each page as its rows are read. An event stream is a method too, which throws and awaits nothing, called with `try` alone and read with `for try await`. An operation newer than the build is called by its declaration: `send`, `walk`, `query` and `events`.
- **Enum members are short.** A member is named by its words in lowerCamelCase: `RestSchema.TileLayerType.line`, `RestSchema.Language.fr`, `DataSchema.SearchTarget.places`, `DataSchema.ActivitySlug.hikingAndTrail`, and a first word that starts with a digit keeps the type's last word, `RestSchema.ElevationTileSize.size512`. Never spell one by the contract's whole name (`.TileLayerTypeLine`, `.PLACES`): no such member exists. Every enum is an open set, so a value the build has never seen decodes as itself and a `switch` over one ends in `default`.
- **Two result shapes.** A Data API method answers the operation's own result, every field of it optional: `select:` narrows the document sent, and a field left out is `nil`. A Map Studio API or Tile API method answers a `Response`: read `data`, beside `metadata`, `status`, `requestId`, `location` and `etag`.
- **Dates are `Date`.** Every timestamp the contract declares arrives decoded, a session's `expires_at` included.
- **Errors are one enum.** Every failure is a `MountayaError`: `.api(APIError)` for whatever the API answered, classified by its `kind`, then `.connection`, `.configuration` (a client or a call set up wrong, refused before anything is sent), `.selection` and `.webhookSignature`. A cancelled task throws `CancellationError` as it is. An error's description ends on the next step its status names, and its `cause` carries the failure under it, a `URLError` or a `DecodingError`, for diagnostics. `isMountayaError(_:)` and `isAPIError(_:)` tell any `Error` apart by the contract's name it declares, `NamedError.name`, an error rebuilt across a boundary included. An `APIError`'s `code`, the first entry's, and each `ErrorEntry`'s are an `APIErrorCode`, one open vocabulary for the Map Studio API, the Data API and the Tile API, with a static member per code (`.limitReached`, `.validationFailed`, `.idempotencyKeyInUse` and the rest), which keeps a code a later release of the API sends exactly as sent; `hasCode(_:)` asks every entry, not the first alone.
- **Trail is the sample app.** `Examples/Trail` in the package's repository is the one app every native SDK ships, a map with its controls and search, an itinerary's profile and tables, and navigation said aloud, run from `Trail.xcodeproj` with its session server beside it; the README's "Examples you can run" says how, and its code is MIT-licensed to copy.
- **Authentication.** Credentials, scopes, session surfaces, rate limits and what a 402 says live in the `mountaya-auth` skill (or https://docs.mountaya.com/en/authentication/). This skill covers only how the client carries them.

## Which product answers which need

| Need | Product | Start with | Read first |
| --- | --- | --- | --- |
| The course editor inside your product (Embedded Studio) | None: it is TypeScript-only | | `mountaya-sdk-typescript` skill |
| Call the Map Studio API, the Data API or the Tile API from an app, a Mac or a Linux server | `MountayaClient` | `Mountaya` | `references/client.md` |
| Keep a session token fresh in an app | `MountayaClient` | `SessionTokenEngine` | `references/client.md` |
| Mint session tokens on a Swift server | `MountayaClient` and `MountayaAdmin`, on macOS or Linux | `.secret(key:)`, `client.admin.sessions.postSession` | `references/client.md` |
| Run an organization: its members, keys, invitations, billing and users | `MountayaAdmin` | `client.admin` | `references/client.md` |
| Manage webhook endpoints, or verify a delivery on a Swift server | `MountayaAdmin` | `client.admin.webhooks`, `constructWebhookEvent` | `mountaya-webhooks` skill, then `references/client.md` |
| Distances, units, formatted values, the elevation profile's numbers or search rows, with no network | `MountayaGeo` | Top-level functions such as `formatDistance` | `references/elements-and-navigation.md` |
| A map in a SwiftUI app on iPhone or iPad | `MountayaElements`, trait `Elements` | `MapEngine`, `MapView` | `references/elements-and-navigation.md` |
| Whether your organization holds white label, the one field a map reads from it, for its watermark, and where the map's read of it stands | `MountayaElements` | `MapEngine.loadOrganization()`, `MapEngine.organization`, `MapEngine.organizationRead` | `references/elements-and-navigation.md` |
| Keep your own views over a map clear of the watermark's frame | `MountayaGeo` | `isWatermarkKeptClear(_:)`, `watermarkClearance`, `watermarkWidth`, `watermarkHeight`, `watermarkInset` | `references/elements-and-navigation.md` |
| The map's controls, panels and search box | `MountayaElements`, trait `Elements` | `MapControls`, `LayersPanel`, `SearchControl` | `references/elements-and-navigation.md` |
| The terrain's height, slope and aspect at a point, read off elevation tiles you hold | `MountayaGeo` | `elevationTilesAt(_:source:)`, `terrainFromElevationTiles(_:source:tiles:)` | `references/elements-and-navigation.md` |
| An elevation profile, the segment and waypoint tables, or a place's card | `MountayaElements`, trait `Elements` | `ItineraryProfile`, `ItinerarySegmentTable`, `ItineraryWaypointTable`, `WaypointCard` | `references/elements-and-navigation.md` |
| A map's state on a Mac, an Apple TV, an Apple Watch or a Vision Pro, drawn by your own views | `MountayaElements`, no trait | `MapEngine` | `references/elements-and-navigation.md` |
| Turn-by-turn guidance on the device, spoken on an iPhone or iPad | `MountayaNavigation`, no trait | `DeviceNavigationEngine` | `references/elements-and-navigation.md` |
| Follow a route with the geo layer alone, or test navigation code | `MountayaGeo` | `RouteFollowingEngine`, `ScriptedNavigationEngine` | `references/elements-and-navigation.md` |
| Test your own code with no network and no renderer | `MountayaClient`, `MountayaElements` | An `HTTPExchange` of your own, `ScriptedMapSurface` | `references/client.md`, then `references/elements-and-navigation.md` |
| A Kotlin Multiplatform app's shared code | None: the Kotlin SDK, whose iOS screens host this package's views | | `mountaya-sdk-kotlin` skill |
| A Flutter app on iPhone, iPad or Android | None: the Dart SDK, whose packages are Flutter's own | | `mountaya-sdk-dart` skill |

The package's line in `Package.swift`, as the README writes it:

<!-- swift:skip a manifest fragment, which an app's own Package.swift declares -->
```swift
.package(url: "https://github.com/mountaya/sdk-swift", from: "0.1.0")
```

A target then names each product it links, `.product(name: "MountayaClient", package: "sdk-swift")`, and a server's target `.product(name: "MountayaAdmin", package: "sdk-swift")` beside it. The map's trait is turned on in the package's line, `traits: ["Elements"]`, which takes a tools 6.1 manifest or newer. In an Xcode project, add the package by the same URL and turn the trait on in the project's package dependencies, where Xcode lists the package's traits: the project file records it as `traits = ( Elements, );`.

## A first program

A first call, as the package README makes it:

```swift
import MountayaClient

let client = try Mountaya(
  credential: .publishable(key: "pk_live_0a1b", sessionToken: "sess_2c3d"),
  language: "fr"
)
let itinerary = try await client.studio.itineraries.getItinerary(itinerary_id: "itn_4e5f")
print(itinerary.data.name, itinerary.status, itinerary.requestId ?? "")
```

An app hands its client a `SessionTokenEngine`, and a share-link visitor's client the share token in place of the key. `fetchSessionFromYourBackend()` stands for your app's call to your own endpoint, which mints with the secret key and answers what `postSession` answered, a `RestSchema.Session`:

```swift
import MountayaClient

// In an app: a publishable key, and a session token your own backend mints with its secret key.
let engine = SessionTokenEngine {
  try await fetchSessionFromYourBackend()
}
let app = try Mountaya(credential: .publishable(key: "pk_live_0a1b", sessionToken: .source(engine)))

// For a visitor holding a share link: the share token replaces the key.
let visitor = try Mountaya(credential: .share(token: "share_6a7b"))

print(app, visitor)
```

Every Swift snippet of this skill is type-checked against the package by the package's own gate, for an iPhone app with the `Elements` trait, and each that guards itself for a server, `#if os(macOS) || os(Linux)`, for macOS too; most are the README's own. The Data API operations themselves, with their bounds, are in the `mountaya-data-api` skill.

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
- *Always write under a token minted for `studio-embedded`.* A write, and every call that acts as a member, takes a publishable key carrying the `studio-embedded` scope and a session token minted with `$0.surface = .studioEmbedded` and `$0.user_id` set. A token minted for any other surface, the default `api` among them, is `.api` with `kind == .authentication` (`401`) there, and the mint itself is `.billing` (`402`) where the organization lacks Embedded Studio and `.forbidden` (`403`) for a key without the scope.
- *Always keep the secret key on a server.* `.secret(key:)` cannot be named in an iOS, iPadOS, tvOS, watchOS, visionOS or Mac Catalyst target, but a macOS app can still build one, so only a server mints session tokens, through `MountayaAdmin`, and an app asks that server for them. The same holds for `constructWebhookEvent` and a webhook's signing secret.
- *Always hand a long-lived client a `SessionTokenEngine`.* `.publishable(key:sessionToken: .source(engine))` mints the next token before the last one expires, and a request made before the first token waits for it. A token passed as a string, as the first call above passes one, expires within minutes and does not tell the client whom it names.
- *Always mint the session token for the member it acts as.* Every call that acts as a member (each write, the collaboration and agent streams, the membership read) needs a token minted with `user_id`. Under a token the client knows is minted without `user_id`, an engine's or a minted `RestSchema.Session`, it refuses such a call with `ConfigurationError` before sending it; a token given as a string is sent, and the API answers `401`.
- *Never wrap a call in a retry loop.* The client already repeats a `429` (never a ceiling's, coded `LIMIT_REACHED`), and a `502`, `503`, `504` or dropped connection where the operation is idempotent or carries an `Idempotency-Key`, on the contract's schedule and within one budget of waits. It never repeats a `412` or a `409` coded `IDEMPOTENCY_ANSWER_UNAVAILABLE`. A second loop, or a caching layer's own retry left on, multiplies the spend.
- *Always classify errors by `MountayaError`'s case and `APIError.kind`, never by the description.* The API's messages are localized and the next step is prose. Both enums grow with the contract, so a `switch` over either keeps a `default`, or lists every case and ends in `@unknown default`. Branch on a code by its `APIErrorCode` member, `error.code == .limitReached` or `error.hasCode(.validationFailed)`, never by a string you spell, and keep a `default` in a `switch` over one, since the vocabulary is open.
- *Never treat a 402 as something code can fix.* Every 402 is `kind == .billing`, whatever fact it refused for: show the error's description, which says which fact applies and where it is resolved, and never retry. What each fact means is in the `mountaya-auth` skill.
- *Never read a field left out of `select:` as missing data.* A Data API result's type is always whole and every field optional, so a field not selected is `nil` whatever the route or the place holds.
- *Always hold one `Mountaya` for the life of the app, and hand it down.* Its session engine, the map's tile credential and the itinerary cache all hang on it, and a client built per view mints a session per view.
- *Always call the engines from the main actor.* `MapEngine`, `SearchEngine`, the navigation engines and the `ItineraryResourceCache` the data elements read through are `@MainActor`, and every engine is `@Observable`: a SwiftUI view reads its state directly, and other code reads `subscribe()`.
- *Never hide, cover, crop or replace the Mountaya watermark.* `MapView` draws it in the top-left corner of the map's safe area, the part the device leaves visible: the insets the system reports through the window, its bars and the display's cutout, never the on-screen keyboard, which neither adds to it nor shrinks it, and never a value your layout sets, so a full-bleed map under `ignoresSafeArea()` shows it below the status bar and beside the Dynamic Island, and at the visual top left in a right-to-left layout too. `MountayaGeo` publishes its frame under the four top-level names every native Mountaya SDK uses: `watermarkWidth`, 180 points, `watermarkHeight`, 180 × 58 / 138, about 76, `watermarkInset`, -4 from the safe area's top-left corner on both axes, and `watermarkClearance`, how far below the safe area's top the frame ends. Lay your own overlays, a search box among them, below `watermarkClearance`, and stop a sheet dragged up at that line, as Trail does. It draws no mark while the read of your organization waits, for one attempt's time budget at most, 35 seconds unless your client names another; it draws the mark once that budget has passed, even while the read is retried, once the read answers without white label or fails, and at once for a client holding no publishable key, and only a later answer of white label takes it off. `map.organizationRead` says which of the five states the read is in: `.waiting`, `.answered(whiteLabel:)`, `.failed`, `.timedOut` or `.noKey`, the last from the making of a map whose client holds no publishable key, whose `loadOrganization()` answers nil and never throws. Nothing of the SDK's own covers it: the control stack in whichever corner you put it, its panels, the tapped marker's label and the readout keep to the safe area and clear of its frame from the map's first drawing, while the read waits too, until it answers white label. A `MapControls` reads the map's own safe area and frame from its engine, so one laid over more than the map still stands clear of the mark; one over a map no view draws holds the frame of the space it is laid in as the map's read holds it, and one with no map, or a `PanelControl` out of any stack, as a waiting read holds it. `MountayaGeo`'s `isWatermarkKeptClear(_:)`, public under that name in every native Mountaya SDK, is the rule all of them keep clear by: a view of yours that follows it over `map.organizationRead` holds the corner and gives it back exactly when the SDK's own do. No view, modifier, engine or argument turns it off. White label is your organization's agreement, and it alone keeps the mark off: a view laid over that frame, a clip or an offset that pushes it out of view works against what every Mountaya map draws by design. Never reach around it either. Two ways around the mark are outside what the SDK can tell apart, and Mountaya's terms of use govern both: answering the organization read yourself through an `HTTPExchange` of your own, and drawing over the map, or recording it without the mark, through the `MLNMapView` that `onReady` hands back, whose snapshot records MapLibre's canvas alone. Ask the organization's owner about white label instead. `white_label` is the one field a map reads from its organization: its controls, units, language, base map and accent are your code's, else the SDK's own.
- *Never expect the SDK to ask for location access.* Nothing in the package asks: your app asks, with `requestWhenInUseAuthorization()` and the `NSLocationWhenInUseUsageDescription` its Info.plist states, before `locate()`, `GeolocateControl` or `DeviceLocationSource` can read a position, and background location is your app's to turn on, `location` and `audio` under `UIBackgroundModes` and `DeviceLocationSource(backgroundUpdates: true)`.
- *Never write a placeholder key with an ellipsis.* `"pk_…"` holds a character no header carries, so `Mountaya(credential:)` refuses it with `ConfigurationError`. Write plain characters, as the README's `pk_live_0a1b` does, or read the key from configuration.

## Live documentation

- The package's repository, its README (installation, every product and every element, each with a snippet its gate compiles) and its changelog: https://github.com/mountaya/sdk-swift
- The Swift SDK's guides: https://docs.mountaya.com/en/sdks/swift/ (overview), https://docs.mountaya.com/en/sdks/swift/install/, https://docs.mountaya.com/en/sdks/swift/quickstart/ (an app) and https://docs.mountaya.com/en/sdks/swift/quickstart-server/ (a server)
- The client, its errors and its pagination: https://docs.mountaya.com/en/sdks/swift/client/, https://docs.mountaya.com/en/sdks/swift/errors/, https://docs.mountaya.com/en/sdks/swift/pagination/, and session tokens in the SDK: https://docs.mountaya.com/en/sdks/swift/authentication/
- On a server, the admin package and webhooks: https://docs.mountaya.com/en/sdks/swift/admin/, https://docs.mountaya.com/en/sdks/swift/webhooks/
- The map, its controls and search: https://docs.mountaya.com/en/sdks/swift/map/, https://docs.mountaya.com/en/sdks/swift/controls/, https://docs.mountaya.com/en/sdks/swift/search/
- Elevation profile and tables: https://docs.mountaya.com/en/sdks/swift/elevation-profile/, https://docs.mountaya.com/en/sdks/swift/tables/
- Geo without a map and turn-by-turn navigation: https://docs.mountaya.com/en/sdks/swift/geo/, https://docs.mountaya.com/en/sdks/swift/navigation/
- Testing and troubleshooting: https://docs.mountaya.com/en/sdks/swift/testing/, https://docs.mountaya.com/en/sdks/swift/troubleshooting/
- Every public name by capability, with the TypeScript name beside it: https://docs.mountaya.com/en/sdks/swift/reference/api/
- Authentication: https://docs.mountaya.com/en/authentication/
- Errors, refusal order and retries: https://docs.mountaya.com/en/apis/conventions/errors/
- Data API: https://docs.mountaya.com/en/apis/data/
- Tile API: https://docs.mountaya.com/en/apis/tiles/
- Webhooks: https://docs.mountaya.com/en/webhooks/
- Product page: https://www.mountaya.com/en/platform/sdks/
- The versioned contract every SDK is written against: https://entire.com/et/mountaya/schemas
