# MountayaClient and MountayaAdmin

Read this before building a client, handling an error, or writing through the Map Studio API. `MountayaAdmin` is the client's admin unit: `import MountayaAdmin` declares `client.admin` on the core's `Mountaya`, the operations that run an organization and mint a session token, with `constructWebhookEvent` and the `WebhookEvent` it answers, and its own types are `AdminSchema`'s. A server or an admin tool links it; an app that shows a map, reads data or navigates does not. The organization lookup is the core's, not the admin unit's: `client.studio.organizations.postOrganizationLookup(body:)` resolves a publishable key, sent in the body with no credential, to its `RestSchema.Organization`, which a map reads for its watermark alone, by its `white_label`. Type names, defaults and options are a snapshot of version `0.2.0` taken 2026-12. Every snippet here is one of the package README's, or holds to it, and the package's gate compiles each: verify there, at https://github.com/mountaya/sdk-swift.

## Contents

1. [Credentials](#credentials)
2. [Session tokens](#session-tokens)
3. [What a method answers](#what-a-method-answers)
4. [Listings, event streams and the Data API](#listings-event-streams-and-the-data-api)
5. [An operation newer than this build](#an-operation-newer-than-this-build)
6. [Errors](#errors)
7. [Retries](#retries)
8. [Writes](#writes)
9. [Running an organization](#running-an-organization)
10. [Webhooks on a server](#webhooks-on-a-server)
11. [Client options and tests](#client-options-and-tests)
12. [Traps to avoid](#traps-to-avoid)

## Credentials

| `Credential` case | Use it for | Composition |
| --- | --- | --- |
| `.publishable(key:sessionToken:)` | Everything an app does | The key alone reads published content. With a session token, every Data API call, and every call that acts as a member under a token minted with `user_id` |
| `.share(token:cookies:)` | A share-link visitor | Replaces the key. Reads the shared resource, and every write under it is refused |
| `.secret(key:)` | `client.admin.sessions.postSession`, through `MountayaAdmin`, and nothing else | A server's, on macOS or Linux: an iOS, iPadOS, tvOS, watchOS, visionOS or Mac Catalyst target cannot name it |

A session token is a `SessionToken`: `.value("sess_...")` or a string literal, `.minted(session)` for a `RestSchema.Session` as `postSession` answered it, `.function { ... }` read on every request, or `.source(engine)` for a `SessionTokenSource` such as `SessionTokenEngine`. Only `.minted` and `.source` tell the client which user the token names.

The client checks a credential where it is built and before each request, and refuses with `MountayaError.configuration` before anything leaves the process. The refusals an agent meets most:

| Refused | Cause | Fix |
| --- | --- | --- |
| Where the client is built | An empty key, a wrong prefix, or a character no header carries, such as the `…` of a placeholder | Pass the key as it was created, read from configuration |
| A call that requires a session token | A Data API call, or a Map Studio API operation that needs one, under a key holding none. Where the engine's last mint failed, the error's `cause` is that failure | Hand the client a `SessionTokenEngine` |
| A call that acts as a member | A write, a collaboration or agent stream, or the membership read, under a token the client knows is minted without `user_id` | Mint the token with `user_id` set to the member signed in |
| Any call but `postSession` | A secret key | Build the app's client with `.publishable` |
| A write, or a read that takes no share token | A share token | Ask for a key and a session token instead |

Every credential prints by its prefix alone (`Credential.secret(key: sk_…)`), in a log, `dump` and the debugger alike.

`Credential.headers(for:language:method:)` answers the headers a credential and a language send to an operation, by what the operation declares and the call's method, `GET` where you name none, or throws the `ConfigurationError` the call would meet: a share token that asks for the visitor's cookies rides a read alone, a `GET`, `HEAD` or `OPTIONS` or an operation declared a read, on the visitor's session, and a write under it is refused.

## Session tokens

A server, on macOS or Linux, imports `MountayaAdmin` and mints with a client built over `.secret(key:)`: `client.admin.sessions.postSession(body:)`, its body an `AdminSchema.SessionCreateParams` built from the publishable key, with `user_id` set in its trailing closure to the person your own sign-in vouches for, read from your server's session and never from the request. Minted without `user_id`, the token reads as the public and writes nothing. Which `user_id` a token may name, which `surface` it is minted for, and what each reads are in the `mountaya-auth` skill; a token whose member writes is minted for `studio-embedded`, as [Writes](#writes) shows. The server answers the app the `data` it received, the core's `RestSchema.Session`: the token, its `expires_at` and its `user_id`.

```swift
import MountayaAdmin
import MountayaClient

// On a server: a session token for the user your backend has signed in, for the app to use.
#if os(macOS) || os(Linux)
  func mintSession(forUser user: String) async throws -> RestSchema.Session {
    let server = try Mountaya(credential: .secret(key: "sk_live_0a1b"))
    let minted = try await server.admin.sessions.postSession(
      body: .init(publishable_key: "pk_live_0a1b") { $0.user_id = user })
    return minted.data
  }
#endif
```

The app follows the token with a `SessionTokenEngine`, whose `mint` calls that endpoint and answers a `RestSchema.Session`, as the credentials snippet of `SKILL.md` shows. Then:

- The engine mints only while something subscribes to it, and a `Mountaya` built over it subscribes for as long as the client lives, so an app that never renders keeps its session fresh.
- It mints the next token 60 seconds before the last expires, or halfway through a shorter life, from the `expires_at` each mint answers, never after a `401`. A request made while the first mint is out waits for it, bounded by its attempt budget and its task. Once no mint is on its way, a call that requires a session is refused with the mint's failure as its `cause`, and any other is sent under the key alone.
- A mint that fails, a timeout your own call set among the failures, is tried again 5 seconds later, each failure in a row after it waiting twice as long as the one before, up to those 60 seconds. A mint your app cancels is not tried again until `refresh()`, `enable()` or a new subscription asks.
- `refresh()` mints now, after a sign-in for instance. `disable()` stops minting and clears the token and its user, on a sign-out, and `enable()` lets it mint again. Replacing `mint` mints nothing, so a SwiftUI body that builds a new closure costs no call.
- A failed mint keeps the token it held and records the failure in `snapshot`, so a refresh that fails while the token lives signs nobody out.
- Where the member changes, the session is the whole statement of who acts: `refresh()` once your endpoint answers for the next member, and make a new `ItineraryResourceCache`, since a cache keeps what the member before read.

## What a method answers

| Surface | Answers | Read |
| --- | --- | --- |
| `client.data.*` | The operation's own result type, every field optional | `places.places?.first?.name` |
| `client.studio.*`, `client.admin.*`, `client.agent.*`, `client.tiles.*` | `Response<Value, Metadata>` | `data`, `metadata`, `status`, `requestId`, `location`, `etag` |
| `getItineraryExport` | `BinaryResponse` | `bytes`, `contentType`, `status`, `requestId` |
| A stream, such as `getAgentRunEvents` or `getItineraryEvents` | `EventStream` | `for try await frame in stream` |

- `client.tiles` reads the layer catalog and the specifications. The tiles themselves are fetched by the map's renderer, never by a method: the `mountaya-tile-api` skill says what each route serves.
- Each method's doc comment names the publishable-key scope it needs, so a `403` says which scope to enable.

## Listings, event streams and the Data API

```swift
import MountayaClient

let client = try Mountaya(credential: .publishable(key: "pk_live_0a1b", sessionToken: "sess_2c3d"))

// A listing is read a page at a time, each page requested as the rows before it are read.
let itineraries = try client.studio.itineraries.walkGetItineraries(
  query: .init { $0.status = .published }, maxPages: 10)
for try await itinerary in itineraries {
  print(itinerary.name)
}

// An event stream reopens, waits and resumes on the contract's schedule, and ends on `done`.
for try await frame in try client.agent.runs.getAgentRunEvents(run_id: "run_0f1e") {
  if case .AgentMessageEvent(let message) = frame.event {
    print(message.content)
  }
}

// An editor stream is read as its member's user, which a session token given as a value does not
// name, so that member's own arrival is not read as the stream moving on.
let editors = try client.studio.collab.getItineraryEvents(itinerary_id: "itn_8f14")
for try await frame in editors.reading(asUser: "usr_7a4e") {
  if case .CollabPresenceJoinEvent(let join) = frame.event {
    print(join.user_id)
  }
}

// A Data API call narrows its document to the fields it selects.
let places = try await client.data.geocode(
  input: .init(query: "Chamonix"),
  select: ["places": ["name": true, "point": true]]
)
print(places.places?.first?.name ?? "")
```

- Every listing that pages has its walk beside its method, `walk` before the operation's name (`walkGetItineraries`), which takes the method's own path and query and reads the listing a page at a time, each page asked for as the rows before it are read, until a page names no next cursor. It sends the query's filters and sort on every page and replaces its `limit` and `cursor`, asking for the operation's own page size, 50, unless you name another `pageSize:`; `maxPages:` caps the requests, and a page size outside 1 to 100 is refused where the walk is built. `PageWalk` walks any paged call you hand it, and `client.walk(_:path:query:headers:pageSize:maxPages:options:)` walks a listing this build prints no method for, by its `OperationDeclaration`, as an `AsyncThrowingStream` of the rows you name.
- A stream method awaits nothing and throws only what it refuses before any request: it answers its `EventStream` at once, called with `try` alone, and the stream opens as its first record is asked for. It reopens, waits and resumes from its last record on the contract's schedule, and ends when the iterating task is cancelled. An agent run's stream ends on `done`. Its `AgentMessageDeltaEvent`s are a live preview: a turn the server retries may stream only part of its text, or none, so show the `AgentMessageEvent` that follows them, which carries the text whole, in their place. A stream that delivers nothing for 45 seconds is a `.connection` error.
- An itinerary's or a zone's editor stream, `getItineraryEvents` or `getZoneEvents`, is read as the member its session token names. A token given as a string or a function does not tell the client whom it names: under one, call `reading(asUser:)` on the stream, or that member's own arrival is read as the stream moving on.
- The Data API is GraphQL, and no query is written by hand: each method sends a generated document selecting every field. `select:` asks for less, as a `FieldSelection` written like JSON, `true` selecting a field whole. The result's type does not narrow, since Swift has no mapped types: it is returned whole, and a field not selected is `nil`. A field outside the operation's tree, an object selected with `true` and a selection naming nothing are refused with `MountayaError.selection` before the request is built.
- Data API calls use persisted queries: the first call with a given document costs two requests against the rate limit, and every call after it one small one.

## An operation newer than this build

An operation the client prints no method for is called by its declaration, written from the contract, and held to every rule a printed method is: `send(_:path:query:headers:body:idempotencyKey:ifMatch:options:)` over an `OperationDeclaration`, `walk(_:path:query:headers:pageSize:maxPages:options:)` for a listing, `query(_:input:select:options:)` over a `DataOperation` and `events(_:path:query:options:)` for a stream:

```swift
import MountayaClient

let client = try Mountaya(credential: .publishable(key: "pk_live_0a1b", sessionToken: "sess_2c3d"))

// A read this build prints no method for, by what the contract declares of it.
let getThing = OperationDeclaration(
  operationId: "getThing", method: "GET", idempotent: true,
  credentials: CredentialDeclaration(requiresSession: true))
let thing: Response<JSONValue, [String: JSONValue]?> = try await client.send(
  getThing, path: "/v1/things/thg_1a2b")
print(thing.data)
```

- A fact the declaration leaves out is the one no operation states by default: the client infers nothing, so write its method, idempotence and credential facts as the contract does.
- `walk` asks for pages of `pageSize:`, 50 unless you name another, and stops after `maxPages:` without an error, as a printed walk does. `events` awaits nothing and throws only what it refuses before any request, as a printed stream method does.

## Errors

```swift
import MountayaClient

let client = try Mountaya(credential: .publishable(key: "pk_live_0a1b"))
do {
  _ = try await client.studio.itineraries.getItinerary(itinerary_id: "itn_4e5f")
} catch let error as MountayaError {
  switch error {
  case .api(let apiError) where apiError.kind == .notFound:
    print("gone", apiError.requestId ?? "")
  case .api(let apiError):
    print(apiError.kind.name, apiError.code?.rawValue ?? "", apiError.retryAfter ?? .zero)
  case .connection:
    print("the request never arrived, after every retry it was owed")
  case .configuration(let configuration):
    print(configuration.message)
  case .selection(let selection):
    print(selection.path)
  case .webhookSignature(let refusal):
    print(refusal.reason)
  @unknown default:
    print(error)
  }
}
```

| `APIError.kind` | Status | Meaning |
| --- | --- | --- |
| `.badRequest` | 400 | The request itself. `errors` holds one entry per rejected field |
| `.authentication` | 401 | An unknown or expired credential, or a call acting as a member under a token minted without `user_id` |
| `.billing` | 402 | A fact about the organization's agreement or its billing details: the `mountaya-auth` skill |
| `.forbidden` | 403 | A missing scope, a page outside the allowed domains, another organization's resource, or a member without the role |
| `.notFound` | 404 | No such resource visible to this credential |
| `.methodNotAllowed` | 405 | No such method on that path |
| `.conflict` | 409 | A collision. A lock held by someone else names its holder in `metadata`, at `holder.id` |
| `.idempotencyKeyInUse` | 409 coded `IDEMPOTENCY_KEY_IN_USE` | The first request with the key is still running. The client asks again for as long as its wait budget lasts |
| `.idempotentAnswerUnavailable` | 409 coded `IDEMPOTENCY_ANSWER_UNAVAILABLE` | The write was made and its answer cannot be given again. `unavailableAnswer` carries its `status`, `location` and `etag`: read the resource again |
| `.preconditionFailed` | 412 | The `ifMatch:` tag is stale. `etag` is the resource's tag now |
| `.payloadTooLarge` | 413 | The body is too large |
| `.rateLimit` | 429 | A spent window, its wait in `retryAfter`, or a ceiling: `code` is `.limitReached`, `LIMIT_REACHED` on the wire, `metadata` names the ceiling with what it allows and what is held, and `retryAfter` is nil |
| `.server` | 5xx | The platform |
| `.data` | 200 | A Data API answer carrying `errors` |
| `.other` | Any other | A status with no row of its own, or a success whose body does not decode |

- `kind.isConflict` is true for all three 409 kinds. `kind.name` is the contract's class name (`"PreconditionFailedError"`), for a log.
- An `APIError` carries `status`, `errors` (with each entry's `code`, `message` and field `path`), `code` (the first entry's), `metadata`, `retryAfter`, `requestId` (the `X-Request-Id`, the one thing to quote to support), `rateLimit` and `etag`. `cause` is for diagnostics, never for matching.
- An error's `code` and each entry's are an `APIErrorCode`, one vocabulary for the codes every surface declares, a static member per code: `.limitReached`, `.idempotencyKeyInUse`, `.validationFailed`, `.forbidden` and the rest. It is open, so a code a later release of the API sends is kept exactly as sent, as `APIErrorCode(rawValue:)`, and never refused: a `switch` over it keeps a `default`. The code is reported beside the kind rather than choosing it. `code` is the first entry's, the one the ladder classifies by, and `hasCode(_:)` asks every entry, since one refusal may name several codes:

```swift
import MountayaClient

func advice(for error: APIError) -> String {
  switch error.code {
  case .limitReached?:
    return "free a place, or change the agreement"
  case .unauthorized?:
    return "check the credential"
  default:
    // Any entry, the first or another: one refusal may name several codes.
    if error.hasCode(.validationFailed) {
      return error.errors.filter { $0.code == .validationFailed }.map(\.message)
        .joined(separator: "\n")
    }
    return error.code?.rawValue ?? "\(error.status)"
  }
}
```

- `MountayaError.idempotencyKey` is the key the call sent, the caller's or the one the client drew, whatever the error: send the same call again with it, never with a new one.
- `isMountayaError(_:)` and `isAPIError(_:)` answer for any `Error?`, by the contract's name an error declares, `NamedError.name`, so a logger or a crash reporter tells the family apart without a `switch`, an error a type of your own rebuilt across a boundary included where it declares the name it was raised under.
- The error under one, a `URLError` or a `DecodingError`, rides along as its `cause`, never as the type you catch; a `ConfigurationError` refusing a call that requires a session carries the session engine's last failed mint there.
- An error's `message`, which its description prints, is the status, the code and the API's message, then the next step its status names: the credential to check on a `401`, where a `402`'s remedies are taken, the scope on a `403`, the stale tag on a `412`, and on a `429` the wait, a ceiling's remedies, or when a spent monthly allowance renews.

## Retries

On by default, `RetryPolicy.standard`: two retries after the first attempt, a 500 ms base up to a 30 s ceiling with full jitter, and 60 s of waiting in all. A client takes its own as `retry:`, and a call as `options: RequestOptions(retry:timeout:)`; a search box asking again on every keystroke wants a call that repeats nothing.

- Repeated: a `429` whatever the operation but a ceiling's; a `502`, `503`, `504` or a dropped connection, a timed-out attempt included, where the operation is idempotent (every Data API operation is) or the request carried an `Idempotency-Key`, which every keyed write does; a `409` coded `IDEMPOTENCY_KEY_IN_USE`, at least a second apart, counted against the wait budget alone.
- Never repeated: any other 4xx, a `412` above all, a `409` coded `IDEMPOTENCY_ANSWER_UNAVAILABLE`, a ceiling, and a `CancellationError`.
- A `Retry-After` replaces the schedule: the seconds it names plus up to one second of jitter. A wait that does not fit what is left of the budget is not taken, and the call throws the error its status maps to, carrying `retryAfter`, to schedule your own call from.
- Each attempt has its own budget: the call's `timeout`, else the larger of the client's (30 s by default) and the operation's own plus five seconds, so a Data API attempt waits 35 s. It bounds an attempt, never the whole call.
- A wait is `Task.sleep`, so cancelling the task ends the call during a wait.

## Writes

Read-only is the default for an agent. When the user explicitly asks for a write, it acts as a member of the organization, so it carries a publishable key with the `studio-embedded` scope and a session token minted for the `studio-embedded` surface, naming that member. Your server mints it as the session tokens snippet does, with the surface set beside the member:

```swift
import MountayaAdmin
import MountayaClient

// On a server: the token a write acts as a member under, minted for the `studio-embedded` surface and
// naming the member your own sign-in vouches for.
#if os(macOS) || os(Linux)
  func mintForWrites(forUser user: String) async throws -> RestSchema.Session {
    let server = try Mountaya(credential: .secret(key: "sk_live_0a1b"))
    let minted = try await server.admin.sessions.postSession(
      body: .init(publishable_key: "pk_live_0a1b") {
        $0.surface = .studioEmbedded
        $0.user_id = user
      })
    return minted.data
  }
#endif
```

The write itself, under that token:

```swift
import MountayaClient

let client = try Mountaya(credential: .publishable(key: "pk_live_0a1b", sessionToken: "sess_2c3d"))
let zone = try await client.studio.zones.getZone(zone_id: "zon_8c9d")

let renamed = try await client.studio.zones.patchZone(
  zone_id: "zon_8c9d",
  body: .init { $0.name = "Vallée Blanche" },
  idempotencyKey: "rename-zon_8c9d-1",
  ifMatch: zone.data.etag,
  options: RequestOptions(timeout: .seconds(10))
)
print(renamed.status, renamed.data.name, renamed.etag ?? "")
```

- A body takes its required fields as arguments and its optional ones in the trailing closure. A property optional and nullable in the contract is a `T??`: left `nil` it is not sent, and `.some(nil)` sends `null`, which clears it.
- A token minted for any other surface, the default `api` among them, is refused by a write with a `401`, `.api` with `kind == .authentication`, and so is one minted without `user_id`. The mint itself is refused with a `402`, `.billing`, while the organization does not hold Embedded Studio, and with a `403`, `.forbidden`, for a key without the `studio-embedded` scope. The member needs a write role; the rest of the key's scopes and the token's surfaces are the `mountaya-auth` skill's.
- Every write but `postSession`, the organization lookup and the collaboration signals sends an `Idempotency-Key`, drawn once per call and the same on every attempt, so a write retried after its answer was lost is answered from the stored answer. To send a write again yourself (after a relaunch, from a queue), pass the `idempotencyKey:` its first call used, which every error of that call carries. The same key with a different request is a `400`.
- `ifMatch:` sends the tag you read the resource under, and the write lands only if nobody changed it since. A stale tag is `.api` with `kind == .preconditionFailed`, never repeated: read the resource again and decide what the write is now. Without `ifMatch:` a write replaces what is there.
- A `.conflict` naming a `holder` is someone else's lock: do not repeat it blindly.
- Never call `deleteItinerary` or one of its siblings on inference. Name the resource back to the user first.

## Running an organization

`client.admin`'s organization, billing and usage operations are a server's or an admin tool's, and a write among them is made only when the user asks, as [Writes](#writes) says. What their types hold that code must know, beyond what https://docs.mountaya.com/en/sdks/swift/admin/ shows:

- `postOrganization(body:)` takes an `AdminSchema.OrganizationCreateParams(name:terms_accepted:)`, and `terms_accepted` must be `true`: it states that the user the session token names accepts Mountaya's Terms of Service on the new organization's behalf and confirms that it acts for business purposes, and Mountaya keeps a dated record of it. Send it only once that user has accepted in your own interface. `false` is `.api` with `kind == .badRequest`, and nothing is created.
- `AdminSchema.OrganizationSubscription` carries `ended_at` and `end_reason`, an `AdminSchema.SubscriptionEndReason` (`.requested`, `.paymentFailed` or `.paymentDisputed`), both nil while the subscription runs. One whose payments still fail after every retry ends `.paymentFailed`, before its `current_period_end_at`, with a final invoice for the requests made since the last one.
- `AdminSchema.SubscriptionDiscount.covers_through` is the last day of usage, in UTC, a repeating discount covers, and its `ends_at` the start of the day after it. `AdminSchema.PromotionCodePreview` carries `duration_in_months` and `covers_through`, what a code would cover were the subscription opened now, so an app can say so before the card is added.
- Each `AdminSchema.UsageDataPoint` and `AdminSchema.UsageTilePoint` names the SDK behind its figure, `client_name`, an `AdminSchema.UsageClientName` (`.sdkTypescript`, `.sdkSwift`, `.sdkKotlin`, `.sdkDart` or `.unknown`), and that SDK's `client_version`, as its requests named them in `X-Mountaya-Client`. Neither changes what counts.
- Every billing period is the calendar month in UTC, so a spent monthly allowance renews on the 1st. What the usage report holds and how the organization is billed are the `mountaya-auth` skill's.
- Code that builds these types itself, a test's fixture for one, names every field their initializers require: `terms_accepted`, `ended_at` and `end_reason`, `covers_through`, and `client_name` beside `client_version`.

## Webhooks on a server

`constructWebhookEvent(rawBody:signatureHeader:secret:tolerance:now:)`, which `import MountayaAdmin` brings, verifies a delivery's `Mountaya-Signature` and answers a `WebhookEvent`, a case per event type. It exists on macOS and Linux only, as `.secret(key:)` does, and takes the body exactly as it arrived, as `Data` or as a `String` read by its UTF-8 bytes. `webhookSecret` stands for the endpoint's signing secret, read from your server's configuration:

```swift
import Foundation
import MountayaAdmin
import MountayaClient

// On a server: the body exactly as it arrived, and its `Mountaya-Signature` header, in; the
// status to answer the delivery with, out.
#if os(macOS) || os(Linux)
  func receive(body: Data, signature: String?) -> Int {
    let event: WebhookEvent
    do {
      event = try constructWebhookEvent(
        rawBody: body, signatureHeader: signature, secret: webhookSecret)
    } catch MountayaError.webhookSignature(let refusal) {
      print(refusal.reason)
      return 400
    } catch {
      return 500
    }

    // Each event arrives at least once: act on its `id` once.
    print(event.id, event.type.rawValue, event.created_at)
    switch event {
    case .organizationMemberUpdated(let event):
      // The membership as it is now, and the role it held before the change.
      print(event.data.object.role.rawValue, event.data.previous_attributes?.role?.rawValue ?? "")
    case .collectionDeleted(let event):
      print("collection \(event.data.object.id) deleted")
    default:
      break
    }
    return 204
  }
#endif
```

- A refusal is the core's `MountayaError.webhookSignature`, so the one catch your server writes for every failure of the SDK catches it too. Its `reason` is `.missingHeader`, `.malformedHeader`, `.signature` (no `v1` matches) or `.timestamp` (the signature matches and `t` is past the tolerance, 300 seconds either way unless you pass another as a `Duration`, `tolerance: .seconds(600)`). `now:` states the clock a delivery is judged by, which a test pins; left out, it is the machine's wall clock.
- A secret that does not start with `whsk_` and a tolerance below 0 are your server's set-up rather than the delivery's: each throws `MountayaError.configuration` before any byte is verified, and the error never quotes the secret.
- An event this build cannot type arrives as `.unknown`, holding the envelope, so it is still acknowledged and deduplicated by its `id`.
- Delivery, retries, ordering, recovery and the endpoint operations (`client.admin.webhooks`) are the `mountaya-webhooks` skill's.

## Client options and tests

`Mountaya(credential:language:baseUrls:retry:timeout:onResponse:exchange:clock:random:wallClock:)` checks everything where it is built:

- `language:` rides every request as `Accept-Language`, and no method takes one. A client given none asks for no language in particular, never for the device's: pass `Locale.preferredLanguages.first` to answer in the user's own. A map given no label language labels in this one.
- `baseUrls:` overrides a host: `rest` (`https://api.mountaya.com`), `tiles` (`https://tiles.mountaya.com`) and `data` (`https://data.mountaya.com`), each left out staying Mountaya's, `BaseURLs.standard`, and an origin may carry a path of its own, a proxy's prefix, which every request's path follows.
- `retry:` and `timeout:` are the client's policy and attempt budget, which a call's `options:` overrides.
- `onResponse:` is told a `ResponseReport` of every attempt an answer came back to: the operation, the surface, the status, the attempt, whether a key's stored answer was replayed, the request id and the rate-limit state. It observes and never steers: the client delays no request on the rate-limit state.
- `exchange:`, `clock:`, `random:` and `wallClock:` are seams: every attempt leaves through the `HTTPExchange` (`SystemExchange` over `URLSession` by default, which keeps no cookie and follows no redirect), every wait is measured on the `Clock`, every jitter and drawn key comes from the `RandomSource`, and a `Retry-After` date is read against the `WallClock`. `SessionTokenEngine(mint:clock:wallClock:)` takes the same two clocks, so a test pins its refresh.

A test answers each attempt itself, with no network:

```swift
import Foundation
import MountayaClient

struct Answered: HTTPExchange {
  func send(_ request: ExchangeRequest) async throws -> ExchangeResponse {
    ExchangeResponse(status: 200, body: ExchangeBody(Data(#"{"data": []}"#.utf8)))
  }
}

let client = try Mountaya(credential: .publishable(key: "pk_test_0a1b"), exchange: Answered())
let activities = try await client.studio.activities.getActivities()
print(activities.data.count)
```

`schemaVersion` names the contract tag the client was printed from, and `modelDigest` the exact model, which a tag cannot name between two releases of the contract.

## Traps to avoid

- Building a `Mountaya` per view, per screen or per call. Each one mints its own session and starts its own caches: build one and hand it down.
- Passing the session token as a string to a long-lived client. It expires within minutes, and every call after it is a `401`.
- Using the `.secret` client for anything but `postSession`, or compiling it into a macOS app that ships to users.
- Writing under a token minted for the default `api` surface. A write answers it `401`: mint the token for `studio-embedded`, naming the member.
- Expecting a share token beside a key. A share token replaces the key, and writes nothing.
- Reading a Data API field you did not select as missing data. It is `nil` because it was not asked for.
- Classifying by the description, the message or `cause`. Match the case and `kind`.
- Writing a `switch` over `APIError.Kind` with neither every case nor a `default`. The ladder grows with the contract.
- Comparing `code` with a string you spell, or reading only the first entry's. Compare with an `APIErrorCode` member, and ask `hasCode(_:)` where any entry may carry the code.
- Treating `CancellationError` as a failure, or wrapping it. It is how a cancelled task ends, and the client never repeats it.
- Answering a `.billing` error in code: a retry, a redirect, a payment form. Show the description, which says where the organization resolves it.
- Retrying a `412`, or sending a write again after a `409` coded `IDEMPOTENCY_ANSWER_UNAVAILABLE`. The first says the resource changed since you read it, and the second that the write landed: read the resource again.
- Handing one `idempotencyKey:` to two different writes. The second is a `400`; the client draws a fresh key for every call you do not hand one.
- Expecting `timeout` to bound the whole retry sequence. It bounds each attempt.
- Writing `terms_accepted: true` into code that creates an organization before its user has accepted the Terms of Service. It records that user's dated acceptance on the organization's behalf: ask for it first.
- Rendering an agent run's deltas as the turn's final text. A retried turn may stream only part of it: the `AgentMessageEvent` carries it whole.
- Verifying a webhook body that was decoded and encoded again. Those are other bytes, and they never verify.
- Expecting answers in the device's language from a client built with no `language:`.
