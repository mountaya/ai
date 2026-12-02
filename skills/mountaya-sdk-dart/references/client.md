# mountaya_client and mountaya_admin

Read this before building a client, handling an error, or writing through the Map Studio API. `mountaya_admin` is the client's admin unit: importing `package:mountaya_admin/mountaya_admin.dart` declares `client.admin` on the core's `Mountaya` as an extension, the operations that run an organization and mint a session token, with `constructWebhookEvent` and the `WebhookEvent` it answers, and its own types are `package:mountaya_admin/admin_schema.dart`'s, imported as `admin_schema`. A server or an admin tool adds it; an app that shows a map, reads data or navigates does not. The organization lookup is the core's, not the admin unit's: `client.studio.organizations.postOrganizationLookup` resolves a publishable key, sent in the body with no credential, to its `rest_schema.Organization`, which a map reads for its watermark alone, by its `white_label`. Class names, defaults and options are a snapshot of version `0.2.0` taken 2026-12. Every snippet here is one of the README's, or holds to it, and the SDK's own gate compiles each: verify there, at https://github.com/mountaya/sdk-dart.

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
10. [Webhooks on a Dart server](#webhooks-on-a-dart-server)
11. [Client options and tests](#client-options-and-tests)
12. [Traps to avoid](#traps-to-avoid)

## Credentials

| `Credential` | Use it for | Composition |
| --- | --- | --- |
| `.publishable(key:, sessionToken:)`, a `PublishableCredential` | Everything an app does | The key alone reads published content. With a session token, every Data API call, and every call that acts as a member under a token minted with `user_id` |
| `.share(token:, cookies:)`, a `ShareCredential` | A share-link visitor | Replaces the key. Reads the shared resource, and every write under it is refused |
| `SecretCredential(key)` | `client.admin.sessions.postSession`, through `mountaya_admin`, and nothing else | A server's: declared on the Dart VM alone, behind a conditional export that leaves it out of every Flutter build, so an app has no symbol to call |

A session token is a `SessionToken`: `.value('sess_...')`, `.minted(session)` for a `rest_schema.Session` as `postSession` answered it, `.function(read)` read on every request, or `.source(engine)` for a `SessionTokenSource` such as `SessionTokenEngine`. Only `.minted` and `.source` tell the client which user the token names.

`Credential(publishableKey:, sessionToken:, shareToken:)` builds the credential from parts you hold apart, a key from your configuration and a token from a link, and applies "a share token replaces the key" itself. It takes no secret key: `SecretCredential(key)` is the one way to hold one.

```dart
import 'package:mountaya_client/mountaya_client.dart';

// From parts held apart: the share token replaces the key, so this client sends the share token alone.
final linked = Mountaya(
  credential: Credential(publishableKey: 'pk_live_0a1b', shareToken: 'share_6a7b'),
);
await linked.close();
```

The client checks a credential where it is built and before each request, and refuses with a `ConfigurationException` before anything leaves the process. The refusals an agent meets most:

| Refused | Cause | Fix |
| --- | --- | --- |
| Where the client is built | An empty key, a wrong prefix, or a character no header carries, such as the `…` of a placeholder | Pass the key as it was created, read from configuration |
| A call that requires a session token | A Data API call, or a Map Studio API operation that needs one, under a key holding none. Where the engine's last mint failed, the exception's `cause` is that failure | Hand the client a `SessionTokenEngine` |
| A call that acts as a member | A write, a collaboration or agent stream, or the membership read, under a token the client knows is minted without `user_id` | Mint the token with `user_id` set to the member signed in |
| Any call but `postSession` | A secret key | Build the app's client with `.publishable` |
| A write, or a read that takes no share token | A share token | Ask for a key and a session token instead |
| Parts that make no credential | A session token with no key among them | Name the key beside it |

A credential prints each key and token by its prefix alone, `PublishableCredential(pk_…)`, so a log never holds one. `Credential.headers(declaration, language:, method:)` answers the headers a credential and a language send to an operation, by what it declares and the call's method, `GET` where you name none, or throws the `ConfigurationException` the call would meet: a share token that rides the visitor's own session through `cookies:` takes its `Cookie` header per request, on a read alone, and a write under it is refused.

## Session tokens

A Dart server mints with a client built over `SecretCredential(key)`, through the admin unit it adds and imports: `client.admin.sessions.postSession`, its body an `admin_schema.SessionCreateParams` built from the publishable key, with `user_id:` set to the person your own sign-in vouches for, read from your server's session and never from the request. Minted without `user_id`, the token reads as the public and writes nothing. Which `user_id` a token may name, which `surface` it is minted for, and what each reads are in the `mountaya-auth` skill; a token whose member writes is minted for `studio-embedded`, as [Writes](#writes) shows. The server answers the app the `data` it received, the core's `rest_schema.Session`: the token, its `expires_at` and its `user_id`, which `.minted` takes as it is.

```dart
import 'package:mountaya_admin/admin_schema.dart' as admin_schema;
import 'package:mountaya_admin/mountaya_admin.dart';
import 'package:mountaya_client/mountaya_client.dart';
import 'package:mountaya_client/rest_schema.dart' as rest_schema;

// On your backend, on the Dart VM: the secret key, which never leaves the server.
final server = Mountaya(credential: SecretCredential('sk_live_8e9f'));

// What your app's `mint` asks your backend for: a session for the user signed in to it.
Future<rest_schema.Session> mintFor(String userId) async {
  final minted = await server.admin.sessions.postSession(
    body: admin_schema.SessionCreateParams(
      publishable_key: 'pk_live_0a1b',
      user_id: userId,
    ),
  );
  return minted.data;
}

final session = await mintFor('usr_7a4e');
print(session.expires_at);
await server.close();
```

The app follows the token with a `SessionTokenEngine(mint:)`, whose `mint` calls that endpoint and answers a `rest_schema.Session`, as the credentials snippet of `SKILL.md` shows. Then:

- The engine runs only while something listens to its `subscribe()` stream, and a `Mountaya` built over it listens until it is closed, so an app that never draws keeps its session fresh. `snapshot` is the token now, its expiry, its user, whether a mint is out and the last failure.
- It mints the next token 60 seconds before the last expires, or halfway through a shorter life, from the `expires_at` each mint answers, never after a `401`. A request made while the first mint is out waits for it. Once no mint is on its way, a call that requires a session is refused with the mint's failure as its `cause`, and any other is sent under the key alone.
- A mint that fails, a `TimeoutException` from a deadline your own call set among the failures, is tried again 5 seconds later, each failure in a row waiting twice as long as the one before, up to those 60 seconds, as a token that arrives already spent is. A mint you cancel, which throws the `AbortedException` an `AbortSignal` aborted with no reason settles with, waits for `refresh()`, `enable()` or a new listener to ask again.
- `refresh()` mints at once, after a sign-in for instance. `disable()` stops minting and clears the token, its expiry and its user, on a sign-out, so a signed-out user's credential cannot be read off its `snapshot`, and `enable()` lets it mint again. `mint` is settable, and setting one mints nothing, so a widget that hands a new function on every build costs no call.
- A failed mint keeps the token it held and records the failure in the snapshot, so a refresh that fails while the token lives signs nobody out.
- Where the member changes, the session is the whole statement of who acts: `refresh()` once your endpoint answers for the next member, and make a new `ItineraryResourceCache`, since a cache keeps what the member before read.

## What a method answers

| Surface | Answers | Read |
| --- | --- | --- |
| `client.data.*` | The operation's own result type, every field nullable | `places.places?.firstOrNull?.name` |
| `client.studio.*`, `client.agent.*`, `client.tiles.*`, and `mountaya_admin`'s `client.admin.*` | `Response<D, M>` | `data`, `metadata`, `status`, `headers`, `header(name)`, `requestId`, `location`, `etag` |
| `getItineraryExport` | `BinaryResponse` | `bytes`, `contentType`, `status`, `header(name)` |
| A stream, such as `getAgentRunEvents` or `getItineraryEvents` | `EventStream`, a single-subscription `Stream` of `EventFrame`s | `await for`, each frame's `event` and `id` |

- `client.tiles` reads the layer catalog and the specifications. The tiles themselves are fetched by the map's renderer, never by a method: the `mountaya-tile-api` skill says what each route serves.
- Each method's documentation names the publishable-key scope it needs, so a `403` says which scope to enable.
- A `format: date-time` value is a `DateTime` in UTC, and a web address a `Url`, which reads as the `String` it holds: `Uri.tryParse(url)` gives its parts. A `Url` you build for a request is refused with a `ConfigurationException` where it has no scheme.
- `header(name)` reads a header in any letter case, `null` where the answer sent none.

## Listings, event streams and the Data API

```dart
import 'package:mountaya_client/data_schema.dart' as data_schema;
import 'package:mountaya_client/mountaya_client.dart';
import 'package:mountaya_client/rest_schema.dart' as rest_schema;

final client = Mountaya(
  credential: .publishable(key: 'pk_live_0a1b', sessionToken: const .value('sess_2c3d')),
);

// A listing is read a page at a time, each page requested as the rows before it are read.
await for (final itinerary in client.studio.itineraries.walkGetItineraries(
  maxPages: 10,
)) {
  print(itinerary.name);
}

// An event stream reopens, waits and resumes on the contract's schedule, and ends on `done`.
await for (final frame in client.agent.runs.getAgentRunEvents(
  run_id: 'run_0f1e',
)) {
  if (frame.event case final rest_schema.AgentMessageEvent message) {
    print(message.content);
  }
}

// An editor stream is read as its member's user, which a session token given as a value does not
// name, so that member's own arrival is not read as the stream moving on.
final editors = client.studio.collab
    .getItineraryEvents(itinerary_id: 'itn_8f14')
    .readingAsUser('usr_7a4e');
await for (final frame in editors) {
  if (frame.event case final rest_schema.CollabPresenceJoinEvent join) {
    print(join.user_id);
  }
}

// A Data API call narrows its document to the fields it selects.
final places = await client.data.geocode(
  input: const data_schema.GeocodeInput(query: 'Chamonix'),
  select: {
    'places': {'name': true, 'point': true},
  },
);
print(places.places?.firstOrNull?.name);
await client.close();
```

- Every listing that pages has its walk beside its method, `walk` and the operation's name (`walkGetItineraries`), a `Stream` of rows. It takes the listing's typed `query:`, its filters and its `sort` sent on every page, sets each page's `limit` and `cursor` itself, and asks for `PageWalk.defaultPageSize` rows, 50, unless you name another `pageSize:`, up to `PageWalk.maxPageSize`, 100; it stops at the last page or after the `maxPages:` you name, without an error, and asks for no further page once your subscription is cancelled. `PageWalk` is the same walk over any listing you page through yourself.
- A stream method answers an `EventStream`, opened when it is listened to: a `break` out of an `await for` closes it, and pausing a subscription pauses the socket. It reopens, waits and resumes from its last record on the contract's schedule. An agent run's stream ends on `done`. Its `AgentMessageDeltaEvent`s are a live preview: a turn the server retries may stream only part of its text, or none, so show the `AgentMessageEvent` that follows them, which carries the text whole, in their place. A stream that delivers nothing for 45 seconds, three missed heartbeats, is a dropped connection, which it reopens as it reopens any other.
- Only a collaboration stream takes `readingAsUser`, before you listen, so naming a user on any other stream does not compile, and the user a minted session or a session source names wins over the one it states. A token given as a value or a function does not tell the client whom it names: under one, call `readingAsUser`, or that member's own arrival is read as the stream moving on.
- A `Stream` the client returns is withdrawn by the `signal` of its `options:` too, and ends with the signal's reason.
- The Data API is GraphQL, and no query is written by hand: each method sends a generated document selecting every field. `select:` asks for less, a `FieldSelection` written as the contract writes one, `true` selecting a field whole, and the narrowed document is sent in the tree's order whatever order you wrote. Dart computes no type from a selection, so the result comes back whole, every field nullable, and a field not selected is `null`. A field outside the operation's tree is refused with a `SelectionException` before the request is built.
- Data API calls use persisted queries: the first call with a given document costs two requests against the rate limit, and every call after it one small one.

## An operation newer than this build

An operation the client prints no method for, one a later contract adds, is called by its declaration, written from the contract, and held to every rule a printed method is: `client.send` takes an `OperationDeclaration` with the decoders of its `data` and `metadata`, `client.walk` reads a listing a page at a time, `client.query` calls a Data API operation by its `DataOperation`, which carries the field tree a `select:` is checked against, and `client.events` opens a stream, each frame carrying an `EventRecord`.

```dart
import 'package:mountaya_client/mountaya_client.dart';

final client = Mountaya(
  credential: .publishable(key: 'pk_live_0a1b', sessionToken: const .value('sess_2c3d')),
);

// A read this build prints no method for, by what the contract declares of it.
const getThing = OperationDeclaration(
  operationId: 'getThing',
  method: 'GET',
  path: '/v1/things/{thing_id}',
  idempotent: true,
  credentials: CredentialDeclaration(requiresSession: true),
);
final thing = await client.send(
  getThing,
  pathParameters: const {'thing_id': 'thg_1a2b'},
  decodeData: (json) => json,
  decodeMetadata: (json) => json,
);
print(thing.data);
await client.close();
```

- A fact the declaration leaves out is the one no operation states by default, its surface, method, path, idempotence, budget and credential facts, whether it `declaresIdempotencyKey` and whether it `isConditional`: the client infers nothing, so write each as the contract does.
- `walk` asks for pages of `pageSize:`, 50 unless you name another, and stops after `maxPages:` without an error, as a printed walk does, sending headers of your own on every page as `send` takes them. A call by its declaration may not name `X-Mountaya-Client`, which the client sends itself.

## Errors

```dart
import 'dart:async';

import 'package:mountaya_client/mountaya_client.dart';

final client = Mountaya(credential: .publishable(key: 'pk_live_0a1b'));
try {
  await client.studio.itineraries.getItinerary(itinerary_id: 'itn_4e5f');
} on NotFoundException catch (failure) {
  print('gone ${failure.requestId}');
} on ApiException catch (failure) {
  print('${failure.name} ${failure.code} ${failure.retryAfter}');
} on ConnectionException catch (failure) {
  print(
    'the request never arrived, after every retry it was owed: ${failure.cause}',
  );
} on ConfigurationException catch (failure) {
  print(failure.message);
} on SelectionException catch (failure) {
  print(failure.path);
}

// A call you withdraw throws its signal's reason, never an error of the ladder.
final signal = AbortSignal.timeout(const Duration(seconds: 5));
try {
  await client.studio.activities.getActivities(
    options: RequestOptions(signal: signal),
  );
} on TimeoutException {
  print('withdrawn after five seconds');
}
await client.close();
```

| Class | Status | Meaning |
| --- | --- | --- |
| `BadRequestException` | 400 | The request itself. `errors` holds one entry per rejected field |
| `AuthenticationException` | 401 | An unknown or expired credential, a call acting as a member under a token minted without `user_id`, or a write under a token minted for another surface than `studio-embedded` |
| `BillingException` | 402 | A fact about the organization's agreement or its billing details: the `mountaya-auth` skill |
| `ForbiddenException` | 403 | A missing scope, a page outside the allowed domains, another organization's resource, or a member without the role |
| `NotFoundException` | 404 | No such resource visible to this credential |
| `MethodNotAllowedException` | 405 | No such method on that path |
| `ConflictException` | 409 | A collision. A lock held by someone else names its holder in `metadata` |
| `IdempotencyKeyInUseException`, a `ConflictException` | 409 coded `IDEMPOTENCY_KEY_IN_USE` | The first request with the key is still running. The client asks again for as long as its wait budget lasts |
| `IdempotentAnswerUnavailableException`, a `ConflictException` | 409 coded `IDEMPOTENCY_ANSWER_UNAVAILABLE` | The write was made and its answer cannot be given again. `answer` carries its `status`, `location` and `etag`: read the resource again |
| `PreconditionFailedException` | 412 | The `ifMatch:` tag is stale. `etag` is the resource's tag now |
| `PayloadTooLargeException` | 413 | The body is too large |
| `RateLimitException` | 429 | A spent window, its wait in `retryAfter`, or a ceiling: `code` is `ApiErrorCode.limitReached`, `LIMIT_REACHED` on the wire, `metadata` names the ceiling with what it allows and what is held, and `retryAfter` is `null` |
| `ServerException` | 5xx | The platform |
| `DataException` | 200 | A Data API answer carrying `errors` |
| `ApiException` | Any other | A status with no class of its own, built by `ApiException.of` |

- Catching `ApiException` catches every error the API answered, a `DataException` answered under a `200` included. An `ApiException` carries `status`, `errors` (each entry's `message`, `code` and `path`), `code` (the first entry's), `metadata`, `retryAfter`, `requestId` (the `X-Request-Id`, the one thing to quote to support), `rateLimit` and `etag`.
- An error's `code`, the first entry's, and each entry's `code` are one type, `ApiErrorCode`: every code the Map Studio API, the Data API and the Tile API declare, as constants, `ApiErrorCode.limitReached`, `ApiErrorCode.unauthorized`, `ApiErrorCode.validationFailed` and the rest, so one `switch` reads a failure of any of them. It stays open, so a code a later release of the API sends is kept as sent, and a `switch` over it keeps a default. The code is reported beside the class rather than choosing it. `hasCode` asks whether any entry carries a code, the first or another, since a refusal may name several at once:

```dart
import 'package:mountaya_client/mountaya_client.dart';

final client = Mountaya(credential: .publishable(key: 'pk_live_0a1b'));
try {
  await client.studio.activities.getActivities();
} on ApiException catch (failure) {
  final advice = switch (failure.code) {
    ApiErrorCode.limitReached => 'free a place, or change the agreement',
    ApiErrorCode.unauthorized => 'check the credential',
    _ => failure.message,
  };
  print(advice);
  if (failure.hasCode(ApiErrorCode.validationFailed)) {
    print(failure.errors.map((entry) => entry.path));
  }
}
await client.close();
```

- Every `MountayaException` carries `name`, the contract's class name (`'PreconditionFailedError'`), for a log and for a build made with `--obfuscate`, which renames classes, and `idempotencyKey`, the key the call sent, the caller's or the one the client drew: send the same call again with it, never with a new one.
- `isMountayaException` and `isApiException` answer for any value, by the contract's name each class declares, so a failure of your own type that implements `NamedException`, one rebuilt from another process's report, is recognised too.
- The exception beneath an error, a `SocketException` or a `FormatException`, rides as its `cause`, with its `causeStackTrace`, never as the class you catch.
- An error's message ends on what to do about it, where its status names a step: the credential to check on a `401`, where a `402`'s remedies are taken, the scope on a `403`, the stale tag on a `412`, and on a `429` the wait, a ceiling's remedies, or the instant a spent monthly allowance renews.
- A test of your own error handling builds the failure it means to handle through its class's public constructor, `NotFoundException()`.

## Retries

On by default, `RetryPolicy.standard`: two retries after the first attempt, waits drawn up to a ceiling that doubles from 500 ms to 30 s, or what a `Retry-After` names, all out of one 60-second budget. A client takes its own as `retry:`, and a call as `options: RequestOptions(retry:, timeout:, signal:)`; a search box asking again on every keystroke wants a call that repeats nothing.

```dart
import 'package:mountaya_client/mountaya_client.dart';

// The contract's schedule with a longer budget of waits for this client, and no retry for one call.
final client = Mountaya(
  credential: .publishable(key: 'pk_live_0a1b'),
  retry: const RetryPolicy(waitBudget: Duration(seconds: 120)),
);
try {
  await client.studio.activities.getActivities(
    options: const RequestOptions(
      retry: RetryPolicy(maxRetries: 0),
      timeout: Duration(seconds: 10),
    ),
  );
} on Object catch (failure) {
  // Whether a failure is one of the family, and whether the API answered it.
  print('${isMountayaException(failure)} ${isApiException(failure)}');
}
await client.close();
```

- Repeated: a `429` whatever the operation but a ceiling's; a `502`, `503`, `504` or a dropped connection where the operation is idempotent (every Data API operation is) or the request carried an `Idempotency-Key`, which every keyed write does; a `409` coded `IDEMPOTENCY_KEY_IN_USE`, at least a second apart, counted against the wait budget alone.
- Never repeated: any other 4xx, a `412` above all, a `409` coded `IDEMPOTENCY_ANSWER_UNAVAILABLE`, a ceiling, and a call you withdrew.
- A wait that does not fit what is left of the budget is not taken, and the call throws the exception its status maps to, carrying `retryAfter`, to schedule your own call from.
- Each attempt has its own budget: the call's `timeout`, else the larger of the client's, 30 seconds by default, and five seconds past the operation's own time, 35 seconds for a Data API call. It bounds an attempt, never the whole call.
- A call is withdrawn by its `AbortSignal`: `abort()`, `AbortSignal.timeout`, `AbortSignal.any` of several, or `AbortSignal.fromFuture` of one you hold. One aborted before it starts sends nothing, and an abort during a request or a wait between two attempts settles it at once with the signal's reason.

## Writes

Read-only is the default for an agent. When the user explicitly asks for a write, it acts as a member of the organization, so it carries a publishable key with the `studio-embedded` scope and a session token minted for the `studio-embedded` surface, naming that member. Your server mints it as the session tokens snippet does, with the surface set beside the member:

```dart
import 'package:mountaya_admin/admin_schema.dart' as admin_schema;
import 'package:mountaya_admin/mountaya_admin.dart';
import 'package:mountaya_client/mountaya_client.dart';
import 'package:mountaya_client/rest_schema.dart' as rest_schema;

// On your backend, under its secret key: the token a write acts as a member under, minted for the
// `studio-embedded` surface and naming the member your own sign-in vouches for.
Future<rest_schema.Session> mintForWrites(Mountaya server, String userId) async {
  final minted = await server.admin.sessions.postSession(
    body: admin_schema.SessionCreateParams(
      publishable_key: 'pk_live_0a1b',
      user_id: userId,
      surface: rest_schema.SessionSurface.studioEmbedded,
    ),
  );
  return minted.data;
}

final server = Mountaya(credential: SecretCredential('sk_live_8e9f'));
final session = await mintForWrites(server, 'usr_7a4e');
print('${session.user_id} ${session.expires_at}');
await server.close();
```

The write itself, under that token:

```dart
import 'package:mountaya_client/mountaya_client.dart';
import 'package:mountaya_client/rest_schema.dart' as rest_schema;

final client = Mountaya(
  credential: .publishable(key: 'pk_live_0a1b', sessionToken: const .value('sess_2c3d')),
);
final zone = await client.studio.zones.getZone(zone_id: 'zon_8c9d');

// Renames the zone and clears its description, under the tag it was read with.
final renamed = await client.studio.zones.patchZone(
  zone_id: 'zon_8c9d',
  body: rest_schema.ZoneUpdateParams(name: 'Vallée Blanche')
    ..description = null,
  idempotencyKey: 'rename-zon_8c9d-1',
  ifMatch: zone.data.etag,
  options: const RequestOptions(timeout: Duration(seconds: 10)),
);
print('${renamed.status} ${renamed.data.name} ${renamed.etag}');
await client.close();
```

- A token minted for any other surface, the default `api` among them, is refused by a write with a `401`, an `AuthenticationException`, and so is one minted without `user_id`. The mint itself is refused with a `402`, a `BillingException`, while the organization does not hold Embedded Studio, and with a `403`, a `ForbiddenException`, for a key without the `studio-embedded` scope. The member needs a write role; the rest of the key's scopes and the token's surfaces are the `mountaya-auth` skill's.
- A body takes its required fields as required named parameters and its optional ones as optional named parameters whose `null` is left out. A property optional and nullable in the contract has three states, so it is a setter on the built value, written in a cascade: left unassigned it is not sent, assigned a value it replaces the stored one, and assigned `null` it sends `null`, which clears it.
- Every write but `postSession`, the organization lookup and the collaboration signals sends an `Idempotency-Key`, the one you pass or one drawn once per call, the same on every attempt, so a write retried after its answer was lost is answered from the stored answer. To send a write again yourself (after a restart, from a queue), pass the `idempotencyKey:` its first call used, which every exception of that call carries. The same key with a different request is a `400`.
- `ifMatch:` sends the tag you read the resource under, or `'*'`, exactly as given, and the write lands only if nobody changed it since. A stale tag is a `PreconditionFailedException` carrying the resource's tag now, never repeated: read the resource again and decide what the write is now. Without `ifMatch:` a write replaces what is there, and the client never writes a tag you did not name.
- A value its own `toJson` refuses, a `Url` with no scheme among them, fails the future the method answers, before any request, and is never thrown out of the call.
- A `ConflictException` naming a holder is someone else's lock: do not repeat it blindly.
- Never call `deleteItinerary` or one of its siblings on inference. Name the resource back to the user first.

## Running an organization

`client.admin`'s organization, billing and usage operations are a server's or an admin tool's, and a write among them is made only when the user asks, as [Writes](#writes) says. What their types hold that code must know, beyond what https://docs.mountaya.com/en/sdks/dart/admin/ shows:

- `postOrganization(body:)` takes an `admin_schema.OrganizationCreateParams(name:, terms_accepted:)`, and `terms_accepted` must be `true`: it states that the user the session token names accepts Mountaya's Terms of Service on the new organization's behalf and confirms that it acts for business purposes, and Mountaya keeps a dated record of it. Send it only once that user has accepted in your own interface. `false` is a `BadRequestException`, and nothing is created.
- `admin_schema.OrganizationSubscription` carries `ended_at` and `end_reason`, an `admin_schema.SubscriptionEndReason` (`requested`, `paymentFailed` or `paymentDisputed`), both `null` while the subscription runs. One whose payments still fail after every retry ends `paymentFailed`, before its `current_period_end_at`, with a final invoice for the requests made since the last one.
- `admin_schema.SubscriptionDiscount`'s `covers_through` is the last day of usage, in UTC, a repeating discount covers, and its `ends_at` the start of the day after it. `admin_schema.PromotionCodePreview` carries `duration_in_months` and `covers_through`, what a code would cover were the subscription opened now, so an app can say so before the card is added.
- Each `admin_schema.UsageDataPoint` and `admin_schema.UsageTilePoint` names the SDK behind its figure, `client_name`, an `admin_schema.UsageClientName` (`sdkTypescript`, `sdkSwift`, `sdkKotlin`, `sdkDart` or `unknown`), and that SDK's `client_version`, as its requests named them in `X-Mountaya-Client`. Neither changes what counts.
- Every billing period is the calendar month in UTC, so a spent monthly allowance renews on the 1st. What the usage report holds and how the organization is billed are the `mountaya-auth` skill's.
- Code that builds these types itself, a test's fixture for one, names every parameter their constructors require: `terms_accepted`, `ended_at` and `end_reason`, `covers_through`, and `client_name` beside `client_version`.

## Webhooks on a Dart server

`constructWebhookEvent(rawBody, signatureHeader, secret, tolerance:, now:)`, which `package:mountaya_admin/mountaya_admin.dart` brings, verifies a delivery's `Mountaya-Signature` and answers a `WebhookEvent`, a class per event type, `<Type>Event`, so a `switch` reads what each carries. It is declared on the Dart VM alone, behind the admin unit's own conditional export, as `SecretCredential` is behind the client's, and takes the body exactly as it arrived, a `Uint8List`, or a `String` read by its UTF-8 bytes. Here on `dart:io`'s own `HttpServer`:

```dart
import 'dart:io';
import 'dart:typed_data';

import 'package:mountaya_admin/mountaya_admin.dart';

// The endpoint's signing secret, `whsk_` included, kept on the server.
final secret = Platform.environment['MOUNTAYA_WEBHOOK_SECRET'] ?? '';
final server = await HttpServer.bind(InternetAddress.anyIPv4, 8080);
await for (final request in server) {
  // The body exactly as it arrived, before any JSON parser reads it.
  final body = await request.fold(
    BytesBuilder(),
    (bytes, chunk) => bytes..add(chunk),
  );
  final WebhookEvent event;
  try {
    event = constructWebhookEvent(
      body.takeBytes(),
      request.headers.value('Mountaya-Signature'),
      secret,
      tolerance: const Duration(minutes: 5),
    );
  } on WebhookSignatureException catch (refusal) {
    print(refusal.reason);
    request.response.statusCode = HttpStatus.badRequest;
    await request.response.close();
    continue;
  }

  // Each event arrives at least once: act on its `id` once.
  print('${event.id} ${event.type} ${event.created_at}');
  switch (event) {
    case OrganizationMemberUpdatedEvent(:final data):
      // The membership as it is now, and the role it held before the change.
      print('${data.object.role} ${data.previous_attributes?.role}');
    case CollectionDeletedEvent(:final data):
      print('collection ${data.object.id} deleted');
  }
  request.response.statusCode = HttpStatus.noContent;
  await request.response.close();
}
```

- A refusal is a `WebhookSignatureException`, a `MountayaException` like every error of the client, so `on MountayaException` catches it beside every other failure. Answer it with a `400`. Its `reason` is `WebhookSignatureReason.missingHeader`, `malformedHeader`, `signature` (no `v1` matches) or `timestamp` (the signature matches and `t` is past the tolerance, 300 seconds either way unless you pass another `tolerance:`, a `Duration`).
- `now:` states the instant a delivery is judged by, which a test pins; left out, it is `package:clock`'s `clock`. While a rotated secret overlaps its successor the header carries a `v1` for each, and either secret verifies.
- A secret that does not open with `whsk_` and a negative tolerance are each a `ConfigurationException`, thrown before the header is read: a mistake in your code, never a delivery to refuse.
- An event this build cannot type arrives as `UnknownWebhookEvent`, holding the contract's envelope, so it is still acknowledged and deduplicated by its `id`, and `WebhookEvent` is not `sealed`, so a `switch` over it never names every type. A field of `previous_attributes` is `null` where it did not move, and `moved` names those that did, so a field that was `null` before reads apart from one that stayed.
- Delivery, retries, ordering, recovery and the endpoint operations (`client.admin.webhooks`) are the `mountaya-webhooks` skill's.

## Client options and tests

`Mountaya(credential:, language:, baseUrls:, retry:, timeout:, httpClient:, onResponse:, decodeOffIsolateAbove:, random:)` checks everything where it is built:

- `language:` rides every request as `Accept-Language`, and no method takes one. A client given none sends `*`, which asks for no language in particular, never for the device's: pass the reader's own, `Localizations.localeOf(context).toLanguageTag()` in a Flutter app, to answer in it. A map given no label language labels in this one.
- `baseUrls:` points a client at another environment, a staging deployment or a proxy, `BaseUrls(rest: Uri.parse('https://api.staging.example.com'))`: each surface's origin, `rest`, `tiles` and `data`, is set on its own, one left out stays Mountaya's, `BaseUrls.standard`, and an origin may carry a path of its own, a proxy's prefix, which every request's path follows.
- `retry:` and `timeout:` are the client's policy and attempt budget, which a call's `options:` overrides.
- `httpClient:` is the seam every attempt leaves through, `package:http`'s `Client`. A client handed none sends through one every such client of the isolate shares, an `IOClient` over `dart:io`'s `HttpClient`, which keeps a connection two minutes after its last request and closes once the last client sending through it is closed. An app that wants the operating system's stack hands it `CupertinoClient` on iOS or `CronetClient` on Android, configured to keep no cookie; a client you hand it is yours, and `close()` leaves it open. No redirect is followed, so no credential reaches a host the contract never named.
- `onResponse:` is told a `ResponseReport` of every attempt an answer came back to: the operation, the surface, the status, the attempt, whether the answer was replayed for a key, the request id and the rate-limit state. It observes and never steers, and what it throws is dropped. The client records nothing else.
- `decodeOffIsolateAbove:` is the body size, 256 KiB by default, above which an answer is decoded off the calling isolate, so a large GeoJSON answer costs a Flutter app no frames.
- `random:` is the `RandomSource` every jitter and every drawn key comes from. Time is no option: the client reads it through `package:clock`'s `clock`, which a zone overrides, so a test drives retries, the session engine's schedule and a stream's silence with `fake_async`, with no wiring and no time of its own spent.
- Every request also names the SDK that made it, `X-Mountaya-Client: mountaya-dart/<version>`, which no call sets, and the organization's usage report names it back, as `client_name` and `client_version`.

A test answers each attempt itself, with `package:http`'s `MockClient`, or its streaming form for an event stream, and no network, and an app watches its traffic through `onResponse`:

```dart
import 'dart:convert';

import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:mountaya_client/mountaya_client.dart';

// A test answers every attempt itself.
final answered = MockClient(
  (request) async => http.Response(
    jsonEncode({'data': <Object?>[]}),
    200,
    headers: {'content-type': 'application/json'},
  ),
);
final client = Mountaya(
  credential: .publishable(key: 'pk_test_0a1b'),
  httpClient: answered,
  onResponse: (report) => print(
    '${report.operationId} ${report.status} attempt ${report.attempt} '
    '${report.requestId} ${report.rateLimit}',
  ),
);
final activities = await client.studio.activities.getActivities();
print(activities.data.length);
// The contract tag this build speaks, and the digest of the exact model it was printed from.
print('$schemaVersion $modelDigest');
await client.close();
```

`schemaVersion` names the contract tag the client was printed from, and `modelDigest` the exact model, which a tag cannot name between two releases of the contract.

## Traps to avoid

- Building a `Mountaya` per screen or per call, or never closing one. Each one mints its own session and starts its own caches: build one, hand it down, and `await client.close()` once.
- Passing the session token as `.value(token)` to a long-lived client. It expires within minutes, and every call after it is a `401`.
- Using the `SecretCredential` client for anything but `postSession`, or expecting it in a Flutter build, which has no symbol for it.
- Writing under a token minted for the default `api` surface. A write answers it `401`: mint the token for `studio-embedded`, naming the member.
- Expecting a share token beside a key. A share token replaces the key, and writes nothing.
- Reading a Data API field you did not select as missing data. It is `null` because it was not asked for.
- Classifying by the message, or by `runtimeType`, which `--obfuscate` renames. Match the class with `on`, or read `name`.
- Writing a `switch` over an exception, a `WebhookEvent` or an `ApiErrorCode` with no default. None is closed, and each grows with the contract.
- Comparing `code` with a string you spell, or reading only the first entry's. Compare with an `ApiErrorCode` constant, and ask `hasCode` where any entry may carry the code.
- Treating a call you withdrew as a failure of the API. It throws your signal's reason, and the client never repeats it.
- Answering a `BillingException` in code: a retry, a redirect, a payment form. Show the message, which says where the organization resolves it.
- Retrying a `PreconditionFailedException`, or sending a write again after an `IdempotentAnswerUnavailableException`. The first says the resource changed since you read it, and the second that the write landed: read the resource again.
- Handing one `idempotencyKey:` to two different writes. The second is a `400`; the client draws a fresh key for every call you do not hand one.
- Expecting `timeout` to bound the whole retry sequence. It bounds each attempt.
- Writing `terms_accepted: true` into code that creates an organization before its user has accepted the Terms of Service. It records that user's dated acceptance on the organization's behalf: ask for it first.
- Rendering an agent run's deltas as the turn's final text. A retried turn may stream only part of it: the `AgentMessageEvent` carries it whole.
- Verifying a webhook body that was decoded and encoded again. Those are other bytes, and they never verify.
- Expecting answers in the device's language from a client built with no `language:`.
- Importing a schema library without its prefix. Many names exist on more than one surface, and the barrel exports none of them.
