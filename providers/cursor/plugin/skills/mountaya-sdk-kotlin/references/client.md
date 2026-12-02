# mountaya-client and mountaya-admin

Read this before building a client, handling an error, or writing through the Map Studio API. `mountaya-admin` is the client's admin unit: importing `com.mountaya.admin.admin` declares `client.admin` on the core's `Mountaya`, the operations that run an organization and mint a session token, with `constructWebhookEvent` and the `WebhookEvent` it answers, and its own types are `AdminSchema`'s. A server or an admin tool depends on it; an app that shows a map, reads data or navigates does not. The organization lookup is the core's, not the admin unit's: `client.studio.organizations.postOrganizationLookup` resolves a publishable key, sent in the body with no credential, to its `RestSchema.Organization`, which a map reads for its watermark alone, by its `white_label`. Class names, defaults and options are a snapshot of version `0.2.0` taken 2026-12. Every snippet here is one of the README's, or a part of one, and the SDK's own build compiles each: verify there, at https://github.com/mountaya/sdk-kotlin.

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
10. [Webhooks on a JVM server](#webhooks-on-a-jvm-server)
11. [Client options and tests](#client-options-and-tests)
12. [Traps to avoid](#traps-to-avoid)

## Credentials

| `Credential` | Use it for | Composition |
| --- | --- | --- |
| `Credential.Publishable(key, sessionToken)` | Everything an app does | The key alone reads published content. With a session token, every Data API call, and every call that acts as a member under a token minted with `user_id` |
| `Credential.Share(token)` | A share-link visitor | Replaces the key. Reads the shared resource, and every write under it is refused |
| `Credential.Secret(key)`, or `Credential(secretKey = ...)` from parts | `client.admin.sessions.postSession`, from `mountaya-admin`, and nothing else | A server's: declared on the jvm alone, so an Android or iOS build has no symbol to call. `Credential.Secret(key)` reads as the class's constructor once `com.mountaya.client.invoke` is imported, as an IDE imports it |

A session token is a `SessionToken`: `SessionToken.Value("sess_...")`, a session as `postSession` answered it, a function read on every request, or `SessionToken.Source(engine)` for a `SessionTokenSource` such as `SessionTokenEngine`. A minted session and a source tell the client which user the token names; a value and a function do not.

`Credential.headers(declaration, language, method)` answers the headers a request of your own carries for an operation, a proxy's or a renderer's, the credential's and the language's, refusing what the client would refuse. `method`, `"GET"` unless you name another, tells a read from a write under a share token that rides the visitor's cookies: such a read goes out on the visitor's session alone, and a write is refused.

The client checks a credential where it is built and before each request, and refuses with `ConfigurationException` before anything leaves the device. The refusals an agent meets most:

| Refused | Cause | Fix |
| --- | --- | --- |
| Where the client is built | An empty key, a wrong prefix, a secret key in a publishable key's place, or a character no header carries, such as the `…` of a placeholder | Pass the key as it was created, read from configuration |
| A call that requires a session token | A Data API call, or a Map Studio API operation that needs one, under a key holding none. Where the engine's last mint failed, the exception's cause is that failure | Hand the client a `SessionTokenEngine` |
| A call that acts as a member | A write, a collaboration or agent stream, or the membership read, under a token the client knows is minted without `user_id` | Mint the token with `user_id` set to the member signed in |
| Any call but `postSession` | A secret key | Build the app's client with `Credential.Publishable` |
| A write, or a read that takes no share token | A share token | Ask for a key and a session token instead |

## Session tokens

A JVM server mints with a client built over `Credential.Secret(key)`, through the admin unit it depends on and imports, `mountaya-admin`'s `com.mountaya.admin.admin`: `client.admin.sessions.postSession`, its body an `AdminSchema.SessionCreateParams` built from the publishable key, with `user_id` set in its builder to the person your own sign-in vouches for, read from your server's session and never from the request. Minted without `user_id`, the token reads as the public and writes nothing. Which `user_id` a token may name, which `surface` it is minted for, and what each reads are in the `mountaya-auth` skill; a token whose member writes is minted for `studio-embedded`, as [Writes](#writes) shows. The server answers the app the `data` it received, the core's `RestSchema.Session`, the token, its `expires_at` and its `user_id`, which `SessionToken.Minted` takes as it is.

```kotlin
import com.mountaya.admin.admin
import com.mountaya.admin.generated.AdminSchema
import com.mountaya.client.Mountaya
import com.mountaya.client.generated.RestSchema

// On a JVM server, over its client built with `Credential.Secret(key)`: a session token for the user your
// own sign-in vouches for, for your app to read with.
suspend fun mintFor(
    server: Mountaya,
    userId: String,
): RestSchema.Session =
    server.admin.sessions
        .postSession(AdminSchema.SessionCreateParams(publishable_key = "pk_live_0a1b") { user_id = userId })
        .data
```

The app follows the token with a `SessionTokenEngine(scope, mint)`, whose `mint` calls that endpoint and answers a `RestSchema.Session`, as the credentials snippet of `SKILL.md` shows. Then:

- The engine runs in the scope you give it, and mints only while something collects its `snapshot`, a `StateFlow` whose `value` is the token now; a `Mountaya` built over it collects it until the client is closed, so an app that never renders keeps its session fresh.
- It mints the next token before the last expires, from the `expires_at` each mint answers, never after a `401`. A request made while the first mint is out waits for it. Once no mint is on its way, a call that requires a session is refused with the mint's failure as its cause, and any other is sent under the key alone.
- `refresh()` mints now, after a sign-in for instance. `disable()` stops minting and clears the token and its user, on a sign-out, and `enable()` lets it mint again. Replacing `mint` mints nothing, so a composable that passes a new lambda on every recomposition costs no call.
- A failed mint keeps the token it held and records the failure in the snapshot, so a refresh that fails while the token lives signs nobody out.
- A mint that fails is tried again five seconds later, each failure in a row waiting twice as long as the one before, up to the 60-second margin the engine refreshes ahead of an expiry by; a token that arrives already spent, its refresh due sooner than those five seconds, counts in the same run, and so does a timeout your own `mint` set with `withTimeout`. A mint your app cancels waits for `refresh()`, `enable()` or a new subscription to ask again.
- Where the member changes, the session is the whole statement of who acts: `refresh()` once your endpoint answers for the next member, and make a new `ItineraryResourceCache`, since a cache keeps what the member before read.

## What a method answers

| Surface | Answers | Read |
| --- | --- | --- |
| `client.data.*` | The operation's own result type, every field nullable | `places.places?.firstOrNull()?.name` |
| `client.studio.*`, `client.agent.*`, `client.tiles.*`, and `mountaya-admin`'s `client.admin.*` | `Response` | `data`, `metadata`, `status`, `requestId`, `location`, `etag` |
| A stream, such as `getAgentRunEvents` or `getItineraryEvents` | `EventStream`, a cold `Flow` of frames | `collect` |

- `client.tiles` reads the layer catalog and the specifications. The tiles themselves are fetched by the map's renderer, never by a method: the `mountaya-tile-api` skill says what each route serves.
- Each method's documentation names the publishable-key scope it needs, so a `403` says which scope to enable.

## Listings, event streams and the Data API

```kotlin
import com.mountaya.client.Credential
import com.mountaya.client.FieldSelection
import com.mountaya.client.Mountaya
import com.mountaya.client.SessionToken
import com.mountaya.client.generated.DataSchema
import com.mountaya.client.generated.RestSchema
import com.mountaya.client.readingAsUser

val client = Mountaya(Credential.Publishable("pk_live_0a1b", SessionToken.Value("sess_2c3d")))

// A listing is read a page at a time, each page requested as the rows before it are read.
client.studio.itineraries
    .walkGetItineraries(maxPages = 10) { sort = RestSchema.GetItinerariesSort.UpdatedAtDescending }
    .collect { itinerary -> println(itinerary.name) }

// An event stream reopens, waits and resumes on the contract's schedule, and ends on `done`.
client.agent.runs.getAgentRunEvents("run_0f1e").collect { frame ->
    val event = frame.event
    if (event is RestSchema.AgentMessageEvent) println(event.content)
}

// An editor stream is read as its member's user, which a session token given as a value does not
// name, so that member's own arrival is not read as the stream moving on.
client.studio.collab.getItineraryEvents("itn_8f14").readingAsUser("usr_7a4e").collect { frame ->
    val event = frame.event
    if (event is RestSchema.CollabPresenceJoinEvent) println(event.user_id)
}

// A Data API call narrows its document to the fields it selects.
val places =
    client.data.geocode(
        DataSchema.GeocodeInput(query = "Chamonix"),
        select =
            FieldSelection {
                field("places") {
                    field("name")
                    field("point")
                }
            },
    )
println(places.places?.firstOrNull()?.name)
client.close()
```

- Every listing that pages has its walk beside its method, `walk` before the operation's name (`walkGetItineraries`), a cold `Flow` of rows that reads the listing a page at a time. It takes the method's own arguments and builder, its filters and its sort, and asks for pages of the size the operation states, 50, unless you name another `pageSize`; `maxPages` is the most pages it requests before it stops without an error. `PageWalk` walks a listing through its method and a builder of yours that applies `paged` last, which sets the page's `limit` and `cursor`. A collector that stops early requests no further page.
- A stream is opened when it is collected and closed when its collector leaves. It reopens, waits and resumes from its last record on the contract's schedule. An agent run's stream ends on `done`. Its `AgentMessageDeltaEvent`s are a live preview: a turn the server retries may stream only part of its text, or none, so show the `AgentMessageEvent` that follows them, which carries the text whole, in their place.
- An itinerary's or a zone's editor stream is read as the member its session token names. A token given as a value or a function does not tell the client whom it names: under one, apply `readingAsUser` to the stream before any other operator, or that member's own arrival is read as the stream moving on.
- The Data API is GraphQL, and no query is written by hand: each method sends a generated document selecting every field. `select` asks for less, a `FieldSelection` built by `field(name)` and a block for the fields beneath it. The result's type does not narrow: it is returned whole, and a field not selected is `null`. A field outside the operation's tree is refused with `SelectionException` before the request is built.
- Data API calls use persisted queries: the first call with a given document costs two requests against the rate limit, and every call after it one small one.

## An operation newer than this build

An operation the client prints no method for is called by its declaration, written from the contract, and held to every rule a printed method is: `Mountaya.send` for one call, `Mountaya.walk` for a listing a page at a time, `Mountaya.query` for a Data API operation and `Mountaya.events` for a stream.

```kotlin
import com.mountaya.client.Credential
import com.mountaya.client.CredentialDeclaration
import com.mountaya.client.DataOperation
import com.mountaya.client.FieldSelection
import com.mountaya.client.Mountaya
import com.mountaya.client.OperationDeclaration
import com.mountaya.client.SessionToken
import kotlinx.serialization.builtins.nullable
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put

val client = Mountaya(Credential.Publishable("pk_live_0a1b", SessionToken.Value("sess_2c3d")))

// A read this build prints no method for, by what the contract declares of it.
val getThing =
    OperationDeclaration(
        operationId = "getThing",
        method = "GET",
        idempotent = true,
        credentials = CredentialDeclaration(requiresSession = true),
    )
val thing =
    client.send(getThing, "/v1/things/thg_1a2b", JsonElement.serializer(), JsonObject.serializer().nullable)
println(thing.data)

// A listing, walked a page at a time: the walk writes the page size and the cursor into the query.
val getThings = OperationDeclaration("getThings", "GET", idempotent = true)
client
    .walk(getThings, "/v1/things", JsonElement.serializer(), query = listOf("kind" to "hut"), maxPages = 5)
    .collect { row -> println(row) }

// A Data API operation, by its name, its input's type and its field tree.
val things = DataOperation("things", "ThingsInput!", FieldSelection { field("things") { field("name") } })
println(client.query(things, buildJsonObject { put("query", "hut") }, JsonElement.serializer()))
client.close()
```

- A fact the declaration leaves out is the one no operation states by default: the client infers nothing, so write its method, idempotence and credential facts as the contract does.
- `walk` asks for pages of `pageSize`, 50 unless you name another, and stops after `maxPages` without an error, as a printed walk does.

## Errors

```kotlin
import com.mountaya.client.ApiException
import com.mountaya.client.ConfigurationException
import com.mountaya.client.ConnectionException
import com.mountaya.client.Credential
import com.mountaya.client.Mountaya
import com.mountaya.client.NotFoundException
import com.mountaya.client.SelectionException
import com.mountaya.client.generated.ApiErrorCode

val client = Mountaya(Credential.Publishable("pk_live_0a1b"))
try {
    client.studio.itineraries.getItinerary("itn_4e5f")
} catch (failure: NotFoundException) {
    println("gone ${failure.requestId}")
} catch (failure: ApiException) {
    if (failure.hasCode(ApiErrorCode.Forbidden)) println("an entry names a scope the key does not reach")
    println("${failure.name} ${failure.code} ${failure.retryAfter}")
} catch (failure: ConnectionException) {
    println("the request never arrived, after every retry it was owed: ${failure.cause}")
} catch (failure: ConfigurationException) {
    println(failure.message)
} catch (failure: SelectionException) {
    println(failure.path)
}
client.close()
```

| Class | Status | Meaning |
| --- | --- | --- |
| `BadRequestException` | 400 | The request itself. `errors` holds one entry per rejected field |
| `AuthenticationException` | 401 | An unknown or expired credential, or a call acting as a member under a token minted without `user_id` |
| `BillingException` | 402 | A fact about the organization's agreement or its billing details: the `mountaya-auth` skill |
| `ForbiddenException` | 403 | A missing scope, a page outside the allowed domains, another organization's resource, or a member without the role |
| `NotFoundException` | 404 | No such resource visible to this credential |
| `MethodNotAllowedException` | 405 | No such method on that path |
| `ConflictException` | 409 | A collision. A lock held by someone else names its holder in `metadata` |
| `IdempotencyKeyInUseException`, a `ConflictException` | 409 coded `IDEMPOTENCY_KEY_IN_USE` | The first request with the key is still running. The client asks again for as long as its wait budget lasts |
| `IdempotentAnswerUnavailableException`, a `ConflictException` | 409 coded `IDEMPOTENCY_ANSWER_UNAVAILABLE` | The write was made and its answer cannot be given again: read the resource again |
| `PreconditionFailedException` | 412 | The `ifMatch` tag is stale. `etag` is the resource's tag now |
| `PayloadTooLargeException` | 413 | The body is too large |
| `RateLimitException` | 429 | A spent window, its wait in `retryAfter`, or a ceiling: `code` is `ApiErrorCode.LimitReached`, `LIMIT_REACHED` on the wire, `metadata` names the ceiling with what it allows and what is held, and `retryAfter` is null |
| `ServerException` | 5xx | The platform |
| `DataException` | 200 | A Data API answer carrying `errors` |
| `ApiException` | Any other | A status with no class of its own |

- Catching `ApiException` catches every error the API answered. An `ApiException` carries `status`, `errors`, `code` (the first entry's), `metadata`, `retryAfter`, `requestId` (the `X-Request-Id`, the one thing to quote to support), `rateLimit` and `etag`.
- An error's `code`, and the `code` of each `ErrorEntry` in its `errors`, are an `ApiErrorCode`: one vocabulary for the Map Studio API, the Data API and the Tile API, a value class in `com.mountaya.client.generated` whose constants are the codes the three declare, `ApiErrorCode.LimitReached`, `ApiErrorCode.Forbidden`, `ApiErrorCode.ValidationFailed` and the rest. It is open, so a code a later release of the API sends is kept exactly as sent, and a `when` over it keeps an `else`. The code is reported beside the class rather than choosing it. `hasCode` asks every entry, not the first alone, since a refusal may name several codes at once:

```kotlin
import com.mountaya.client.ApiException
import com.mountaya.client.Credential
import com.mountaya.client.Mountaya
import com.mountaya.client.generated.ApiErrorCode

val client = Mountaya(Credential.Publishable("pk_live_0a1b"))
try {
    client.studio.activities.getActivities()
} catch (failure: ApiException) {
    val advice =
        when (failure.code) {
            ApiErrorCode.LimitReached -> "free a place, or change the agreement"
            ApiErrorCode.Unauthorized -> "check the credential"
            // The vocabulary is open: a code a later release of the API sends lands here, as sent.
            else -> failure.code?.value ?: "${failure.status}"
        }
    println(advice)
    // Any entry, the first or another: one refusal may name several codes.
    if (failure.hasCode(ApiErrorCode.ValidationFailed)) {
        println(failure.errors.filter { it.code == ApiErrorCode.ValidationFailed }.map { it.message })
    }
}
client.close()
```
- Every `MountayaException` carries `name`, the contract's class name (`"PreconditionFailedError"`), for a log and for R8, which renames classes, and `idempotencyKey`, the key the call sent, the caller's or the one the client drew: send the same call again with it, never with a new one.
- `isMountayaException` and `isApiException` answer for any `Throwable`, by the contract's name each class declares, so a `NamedException` of your own, a failure rebuilt where the client's classes did not reach, is recognised too.
- The failure beneath an error, the exchange's own or the decoder's, rides as its `cause`, never as the class you catch. The decoder's carries no byte of the answer, so a token or a secret in a body that did not decode never reaches a log.
- An error's message is the API's own words, then the next step its status names: the credential to check on a `401`, where a `402`'s remedies are taken, the scope on a `403`, the stale tag on a `412`, and on a `429` the wait, a ceiling's remedies, or when a spent monthly allowance renews.

## Retries

On by default: two retries after the first attempt, a 500 ms base up to a 30 s ceiling with full jitter, and 60 s of waiting in all. A client takes its own policy as `retry`, and a call as its `options`; a search box asking again on every keystroke wants a call that repeats nothing.

- Repeated: a `429` whatever the operation but a ceiling's; a `502`, `503`, `504` or a dropped connection where the operation is idempotent (every Data API operation is) or the request carried an `Idempotency-Key`, which every keyed write does; a `409` coded `IDEMPOTENCY_KEY_IN_USE`, at least a second apart, counted against the wait budget alone.
- Never repeated: any other 4xx, a `412` above all, a `409` coded `IDEMPOTENCY_ANSWER_UNAVAILABLE`, a ceiling, and a `CancellationException`.
- A `Retry-After` replaces the schedule: the seconds it names plus up to one second of jitter. A wait that does not fit what is left of the budget is not taken, and the call throws the exception its status maps to, carrying `retryAfter`, to schedule your own call from.
- Each attempt has its own budget, the call's `timeout` where it names one, which bounds an attempt and never the whole call. Every wait and every budget runs on the caller's coroutine time, so cancelling the coroutine ends the call during a wait, and a test under `runTest` spends none of its own once it hands the client its test dispatcher as `dispatcher`.

## Writes

Read-only is the default for an agent. When the user explicitly asks for a write, it acts as a member of the organization, so it carries a publishable key with the `studio-embedded` scope and a session token minted for the `studio-embedded` surface, naming that member. Your server mints it as the session tokens snippet does, with the surface set beside the member:

```kotlin
import com.mountaya.admin.admin
import com.mountaya.admin.generated.AdminSchema
import com.mountaya.client.Mountaya
import com.mountaya.client.SessionToken
import com.mountaya.client.generated.RestSchema

// On your backend, under its secret key: the token a write acts as a member under, minted for the
// `studio-embedded` surface and naming the member your own sign-in vouches for.
suspend fun mintForWrites(
    server: Mountaya,
    userId: String,
): SessionToken {
    val minted =
        server.admin.sessions.postSession(
            AdminSchema.SessionCreateParams(publishable_key = "pk_live_0a1b") {
                user_id = userId
                surface = RestSchema.SessionSurface.StudioEmbedded
            },
        )
    return SessionToken.Minted(minted.data)
}
```

The write itself, under that token:

```kotlin
import com.mountaya.client.Credential
import com.mountaya.client.Mountaya
import com.mountaya.client.RequestOptions
import com.mountaya.client.SessionToken
import com.mountaya.client.generated.RestSchema
import kotlin.time.Duration.Companion.seconds

val client = Mountaya(Credential.Publishable("pk_live_0a1b", SessionToken.Value("sess_2c3d")))
val zone = client.studio.zones.getZone("zon_8c9d")

val renamed =
    client.studio.zones.patchZone(
        "zon_8c9d",
        body = RestSchema.ZoneUpdateParams { name = "Vallée Blanche" },
        options = RequestOptions(timeout = 10.seconds),
    ) {
        idempotencyKey = "rename-zon_8c9d-1"
        ifMatch = zone.data.etag
    }
println("${renamed.status} ${renamed.data.name} ${renamed.etag}")
client.close()
```

- A token minted for any other surface, the default `api` among them, is refused by a write with a `401`, an `AuthenticationException`, and so is one minted without `user_id`. The mint itself is refused with a `402`, a `BillingException`, while the organization does not hold Embedded Studio, and with a `403`, a `ForbiddenException`, for a key without the `studio-embedded` scope. The member needs a write role; the rest of the key's scopes and the token's surfaces are the `mountaya-auth` skill's.
- A body is built by a factory named after its type, which takes the required fields as arguments and sets the optional ones in its trailing builder. A property optional and nullable in the contract has three states there: left unassigned it is not sent, assigned a value it replaces the stored one, and assigned `null` it sends `null`, which clears it.
- Every write but `postSession`, the organization lookup and the collaboration signals sends an `Idempotency-Key`, drawn once per call and the same on every attempt, so a write retried after its answer was lost is answered from the stored answer. To send a write again yourself (after a restart, from a queue), set the `idempotencyKey` its first call used, which every exception of that call carries. The same key with a different request is a `400`.
- `ifMatch` sends the tag you read the resource under, and the write lands only if nobody changed it since. A stale tag is a `PreconditionFailedException`, never repeated: read the resource again and decide what the write is now. Without `ifMatch` a write replaces what is there.
- A `ConflictException` naming a holder is someone else's lock: do not repeat it blindly.
- Never call `deleteItinerary` or one of its siblings on inference. Name the resource back to the user first.

## Running an organization

`client.admin`'s organization, billing and usage operations are a server's or an admin tool's, and a write among them is made only when the user asks, as [Writes](#writes) says. What their types hold that code must know, beyond what https://docs.mountaya.com/en/sdks/kotlin/admin/ shows:

- `postOrganization` takes an `AdminSchema.OrganizationCreateParams(name, terms_accepted)`, and `terms_accepted` must be `true`: it states that the user the session token names accepts Mountaya's Terms of Service on the new organization's behalf and confirms that it acts for business purposes, and Mountaya keeps a dated record of it. Send it only once that user has accepted in your own interface. `false` is a `BadRequestException`, and nothing is created.
- `AdminSchema.OrganizationSubscription` carries `ended_at` and `end_reason`, an `AdminSchema.SubscriptionEndReason` (`Requested`, `PaymentFailed` or `PaymentDisputed`), both null while the subscription runs. One whose payments still fail after every retry ends `PaymentFailed`, before its `current_period_end_at`, with a final invoice for the requests made since the last one.
- `AdminSchema.SubscriptionDiscount`'s `covers_through` is the last day of usage, in UTC, a repeating discount covers, and its `ends_at` the start of the day after it. `AdminSchema.PromotionCodePreview` carries `duration_in_months` and `covers_through`, what a code would cover were the subscription opened now, so an app can say so before the card is added.
- Each `AdminSchema.UsageDataPoint` and `AdminSchema.UsageTilePoint` names the SDK behind its figure, `client_name`, an `AdminSchema.UsageClientName` (`SdkTypescript`, `SdkSwift`, `SdkKotlin`, `SdkDart` or `Unknown`), and that SDK's `client_version`, as its requests named them in `X-Mountaya-Client`. Neither changes what counts.
- Every billing period is the calendar month in UTC, so a spent monthly allowance renews on the 1st. What the usage report holds and how the organization is billed are the `mountaya-auth` skill's.
- Code that builds these types itself, a test's fixture for one, names every field their factories require: `terms_accepted`, `ended_at` and `end_reason`, `covers_through`, and `client_name` beside `client_version`.

## Webhooks on a JVM server

`constructWebhookEvent(rawBody, signatureHeader, secret, tolerance, now)`, from `mountaya-admin`, verifies a delivery's `Mountaya-Signature` and answers a `WebhookEvent`, a class per event type, so a `when` reads what each carries and keeps an `else`. A server depends on `mountaya-admin` and imports `com.mountaya.admin.constructWebhookEvent`, `com.mountaya.admin.WebhookSignatureException` and `com.mountaya.admin.generated.WebhookEvent`. It is declared on the jvm alone, as `Credential.Secret(key)` is, and takes the body exactly as it arrived, as a `ByteArray` or as a `String` read by its UTF-8 bytes; the secret is the endpoint's, `whsk_` included, kept in your server's configuration:

```kotlin
import com.mountaya.admin.WebhookSignatureException
import com.mountaya.admin.constructWebhookEvent
import com.mountaya.admin.generated.WebhookEvent
import kotlin.time.Duration.Companion.seconds

// On a JVM server: the body exactly as it arrived, and its `Mountaya-Signature` header, in; the status
// to answer the delivery with, out.
fun receive(
    rawBody: ByteArray,
    signatureHeader: String?,
): Int {
    val event =
        try {
            constructWebhookEvent(
                rawBody,
                signatureHeader,
                // The endpoint's signing secret, `whsk_` included, from the server's configuration.
                System.getenv("MOUNTAYA_WEBHOOK_SECRET").orEmpty(),
                tolerance = 300.seconds,
            )
        } catch (refusal: WebhookSignatureException) {
            println(refusal.reason)
            return 400
        }

    // Each event arrives at least once: act on its `id` once.
    println("${event.id} ${event.type} ${event.created_at}")
    when (event) {
        is WebhookEvent.OrganizationMemberUpdated -> println(event.data.`object`.role)
        is WebhookEvent.CollectionDeleted -> println("collection ${event.data.`object`.id} deleted")
        else -> Unit
    }
    return 204
}
```

- A refusal is a `WebhookSignatureException`, a `MountayaException` like every error of the client, answered with a `400`, whose `reason` is `MissingHeader`, `MalformedHeader`, `Signature` (no `v1` matches) or `Timestamp` (the signature matches and `t` is past the tolerance, 300 seconds either way unless you pass another `tolerance`, a `Duration`). `now`, an `Instant`, states the clock a delivery is judged by, which a test pins; left out, it is the machine's wall clock.
- A secret that does not open with `whsk_` and a negative `tolerance` are each a `ConfigurationException`, thrown before the header is read: a mistake in your code, never a delivery to refuse.
- An event this build cannot type arrives as `WebhookEvent.Unknown`, holding the envelope, so it is still acknowledged and deduplicated by its `id`.
- Delivery, retries, ordering, recovery and the endpoint operations (`client.admin.webhooks`) are the `mountaya-webhooks` skill's.

## Client options and tests

`Mountaya(credential, language, baseUrls, retry, timeout, onResponse, exchange, clock, random, dispatcher)` checks everything where it is built:

- `language` rides every request as `Accept-Language`, and no method takes one. A client given none asks for no language in particular, never for the device's: pass the user's own to answer in it. A map given no label language labels in this one.
- `baseUrls` points a surface at another origin, a staging deployment or a proxy, `BaseUrls(rest = Url("https://api.staging.example.com"))`, a surface left out staying Mountaya's; `BaseUrls.standard`, the default, is Mountaya's for all three. An origin with no scheme is refused where `BaseUrls` is built.
- `onResponse` is told of every attempt an answer came back to, with the rate-limit state it carried. It observes and never steers: the client delays no request on the rate-limit state.
- `exchange`, `clock`, `random` and `dispatcher` are seams: every attempt leaves through the `HttpExchange` (`SystemExchange` by default, over OkHttp on the jvm and Android and URLSession on iOS, which keeps no cookie, follows no redirect and times nothing out of its own), a `Retry-After` date and a token's expiry are read on the `Clock`, every jitter and drawn key comes from the `RandomSource`, and each answer is read and decoded on the `CoroutineDispatcher`, `Dispatchers.Default` unless you pass another, so a call made from the main thread parses nothing there. A test under `runTest` passes its own, `StandardTestDispatcher(testScheduler)`. An `ExchangeRequest` prints its method and its address alone, never the headers that carry the credential.

A test answers each attempt itself, with no network, and an app watches its traffic by wrapping the platform's exchange:

```kotlin
import com.mountaya.client.Credential
import com.mountaya.client.ExchangeBody
import com.mountaya.client.ExchangeRequest
import com.mountaya.client.ExchangeResponse
import com.mountaya.client.HttpExchange
import com.mountaya.client.Mountaya
import com.mountaya.client.SystemExchange

// A test answers every attempt itself.
val answered =
    object : HttpExchange {
        override suspend fun send(request: ExchangeRequest): ExchangeResponse =
            ExchangeResponse(200, body = ExchangeBody("""{"data": []}""".encodeToByteArray()))
    }
val client = Mountaya(Credential.Publishable("pk_test_0a1b"), exchange = answered)
println(client.studio.activities.getActivities().data.size)

// An app watches its traffic by wrapping the platform's own exchange.
val platform = SystemExchange()
val watched =
    object : HttpExchange {
        override suspend fun send(request: ExchangeRequest): ExchangeResponse {
            val response = platform.send(request)
            println("$request ${response.status} ${response.header("X-Request-Id")}")
            return response
        }
    }
val app = Mountaya(Credential.Publishable("pk_live_0a1b"), exchange = watched)
app.close()
client.close()
```

`SCHEMA_VERSION` names the contract tag the client was printed from, and `MODEL_DIGEST` the exact model, which a tag cannot name between two releases of the contract.

## Traps to avoid

- Building a `Mountaya` per screen or per call, or never closing one. Each one mints its own session and starts its own caches: build one, hand it down, and close it once.
- Passing the session token as a `SessionToken.Value` to a long-lived client. It expires within minutes, and every call after it is a `401`.
- Using the secret-key client for anything but `postSession`, or building it into a desktop app that ships to users.
- Writing under a token minted for the default `api` surface. A write answers it `401`: mint the token for `studio-embedded`, naming the member.
- Expecting a share token beside a key. A share token replaces the key, and writes nothing.
- Reading a Data API field you did not select as missing data. It is `null` because it was not asked for.
- Classifying by the message, or by `::class.simpleName`, which R8 renames. Match the class with `is` or `catch`.
- Writing a `when` over an exception, a `WebhookEvent` or an `ApiErrorCode` with no `else`. Each grows with the contract.
- Comparing `code` with a string you spell, or reading only the first entry's. Compare with an `ApiErrorCode` constant, and ask `hasCode` where any entry may carry the code.
- Catching `CancellationException` as a failure, or wrapping it. It is how a cancelled coroutine ends, and the client never repeats it.
- Answering a `BillingException` in code: a retry, a redirect, a payment form. Show the message, which says where the organization resolves it.
- Retrying a `PreconditionFailedException`, or sending a write again after an `IdempotentAnswerUnavailableException`. The first says the resource changed since you read it, and the second that the write landed: read the resource again.
- Handing one `idempotencyKey` to two different writes. The second is a `400`; the client draws a fresh key for every call you do not hand one.
- Writing `terms_accepted = true` into code that creates an organization before its user has accepted the Terms of Service. It records that user's dated acceptance on the organization's behalf: ask for it first.
- Rendering an agent run's deltas as the turn's final text. A retried turn may stream only part of it: the `AgentMessageEvent` carries it whole.
- Verifying a webhook body that was decoded and encoded again. Those are other bytes, and they never verify.
- Expecting answers in the device's language from a client built with no `language`.
