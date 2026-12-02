# @mountaya/client and @mountaya/client-react

Read this before constructing a client, handling an error, or writing through the Map Studio API. Class names, defaults and options are a snapshot of version `0.2.0` taken 2026-12. Each package's README lists its exact exports: verify there, or at https://docs.mountaya.com/en/sdks/typescript/client/.

## Contents

1. [Credentials](#credentials)
2. [Session tokens](#session-tokens)
3. [What a method resolves to](#what-a-method-resolves-to)
4. [Selecting Data API fields](#selecting-data-api-fields)
5. [Errors](#errors)
6. [Retries](#retries)
7. [Writes](#writes)
8. [Running an organization](#running-an-organization)
9. [Client options](#client-options)
10. [React bindings](#react-bindings)
11. [Traps to avoid](#traps-to-avoid)

## Credentials

| Credential member | Use it for | Composition |
| --- | --- | --- |
| `publishableKey` | Browser-safe access | On its own, reads published content |
| `sessionToken` | Organization-scoped access, every Data API call, and every call that acts as a member | Accompanies the key. A `SessionTokenEngine`, a string, or a function returning the current token. For a call that acts as a member, minted with `user_id`: the token names the member |
| `secretKey` | `postSession` and nothing else | On its own, server only |
| `shareToken` | A share-link visitor | Replaces the key. Read-only |

```ts
import { Mountaya } from "@mountaya/client";

// Published data on the Map Studio and Tile APIs, from anywhere.
new Mountaya({ credential: { publishableKey: "pk_your_publishable_key" } });

// Organization-scoped. Every Data API call needs the session token. Minted without `user_id`, it
// reads content as the key alone does, never a draft. Minted with `user_id`, the token reads the
// drafts and names the member every write acts as, who must hold a write role in the key's
// organization.
new Mountaya({ credential: { publishableKey: "pk_your_publishable_key", sessionToken } });
```

Every call that acts as a member (each write, the collaboration and agent streams, the membership read) needs a token minted with `user_id`: the token names the member, and no header does. A `SessionTokenEngine` reads the `user_id` its mint answers, so the client refuses such a call under a token minted without `user_id` before sending it; a token held as a string is sent for the API to decide, which answers it with a `401`. `client.transport.actsAsMember` answers whether a call that acts as a member can be made now, and `client.transport.reachesSessionOperations` whether a client can make the calls that need a session token at all.

The client reads what each operation declares and refuses a call that cannot work before anything is sent, with a `MountayaConfigurationError` naming the operation. The messages an agent meets most:

| Message says | Cause | Fix |
| --- | --- | --- |
| "requires a session token beside the publishable key" | A Data API call, or a Map Studio operation that needs one, on a client holding no token. Where the engine's last mint failed, the error's `cause` is that failure | Mint a token on a server and hand the client a `SessionTokenEngine` as `sessionToken` |
| "does not take a secret key" | Any call but `postSession` on a `{ secretKey }` client | Use a second client built with `{ publishableKey, sessionToken }` |
| "holds a token minted without user_id" | A write, or a read that acts as a member, under a session token minted without `user_id` | Mint the token with `user_id` set to the member signed in |
| "answers an event stream" | A collaboration feed or an agent run's events, called as a method | Open it with `createCollabTransport` or `createAgentTransport` from `@mountaya/client/events` |

Two defences keep a secret key out of a browser bundle. `@mountaya/client/browser` has no secret-key credential type, so `{ secretKey }` does not compile there. And constructing a client with an `sk_` where both `window` and `document` exist throws `MountayaConfigurationError`, and so does constructing one in a React Native application, whose bundle every device that installs it holds. A worker holds neither global, so import `@mountaya/client/browser` there: the browser entry is a worker's defence.

## Session tokens

Mint on a server:

```ts
import { Mountaya } from "@mountaya/client";
import { MountayaAdmin } from "@mountaya/client/admin";

const secretKey = process.env.MOUNTAYA_SECRET_KEY;
if (secretKey === undefined) {
  throw new Error("MOUNTAYA_SECRET_KEY is not set.");
}

const server = new Mountaya({ credential: { secretKey } });
const { data } = await new MountayaAdmin(server).sessions.postSession({
  // The person your own sign-in vouches for, read from your server's session, never from the
  // request. Leave it out for a token your backend keeps, which no call acting as a member takes.
  body: { publishable_key: "pk_your_publishable_key", user_id: userId },
});
// Send data.token to the browser. It is short-lived, carries data.expires_at, and names the
// member it acts as at data.user_id.
```

`user_id` must be a member of the key's organization or hold a pending invitation to it, and any other is a `403` with nothing minted. A refused `user_id` is limited on its own, ten a minute per secret key and `user_id`, so it never locks out the tokens minted for everyone else.

Follow a token that rotates, in a browser:

```ts
import { Mountaya, SessionTokenEngine } from "@mountaya/client/browser";

// The engine mints through your endpoint, which holds the secret key, and refreshes each token
// before it expires. An answer that is not a success rejects, and the engine asks again.
const session = new SessionTokenEngine({
  mint: async () => {
    const response = await fetch("/api/mountaya-session");
    if (!response.ok) {
      throw new Error(`The session endpoint answered ${response.status}.`);
    }

    return response.json();
  },
});
// The engine refreshes while something subscribes to it: hold it for the page's life.
session.subscribe(() => undefined);

const mountaya = new Mountaya({
  credential: { publishableKey: "pk_your_publishable_key", sessionToken: session },
});
```

Your endpoint calls `POST /v1/sessions` with `{ publishable_key, user_id }`, the signed-in person as `user_id`, and returns the `{ token, expires_at, user_id }` it receives: the engine reads the user the token names off `user_id`. Hand the client the engine itself: a request made while a mint is out waits for it, bounded by the call's `signal` and its `timeoutMs`, and goes out with the token it lands, so a page's first reads carry the session. Once the wait ends with no token (the mint failed, or minting is disabled), a call that requires a session is refused with the mint's error as `cause`, and any other goes out under the key alone. In React, `useSessionToken` from `@mountaya/client-react` holds the engine and returns it as `session`.

`client.transport.credentialScope` keys a query cache: it names the user the engine reports, so a page whose person signs out or switches account serves nobody what the person before them read, and a refresh for the same person keeps every entry. Until the first token lands, `client.transport.credentialScopePending` is true, since the scope does not name the user yet: hold a read keyed by the scope until it turns false, and it is sent once, under that user. `@mountaya/client-react` does so for every read it makes. `client.transport.subscribeCredentialScope(listener)` tells a listener each time either moves.

## What a method resolves to

| Surface | Resolves to | Read |
| --- | --- | --- |
| `mountaya.studio.*`, `new MountayaAdmin(mountaya).*`, `mountaya.tiles.*` | The response envelope | `const { data, extensions } = await ...` |
| `mountaya.data.*` | The operation's own field | `const { routes } = await mountaya.data.directions(...)` |
| The itinerary export | A `BinaryBody` | `const { bytes, contentType, filename } = await ...` |

```ts
const { data: itinerary } = await mountaya.studio.itineraries.getItinerary({ itinerary_id });
const { data: itineraries, extensions } = await mountaya.studio.itineraries.getItineraries({
  query: { limit: 10, sort: "name" },
});

console.log(itinerary.name, itineraries.length, extensions.metadata.pagination.next_cursor);
```

- `getItineraries` is a flat listing of itineraries, filtered (`status`, `is_private`, `activity_id`, `in_collection`, `updated_since`, `q`) and sorted by one `sort` key. `getZones` and `getCollections` list the same way, `getZones` filtered by `status` and `is_private` among others, and `getCollections({ query: { itinerary_id } })` lists where an itinerary is filed.
- Every listing pages by cursor: 50 rows when the call names no `limit` (1 to 100), and the next page asked for with the `next_cursor` the last one reported, `null` on the last page. `paginate(method, args)` from `@mountaya/client` walks it to its end as an `AsyncIterable`, and only a `null` cursor ends it: a page that holds no row and names a cursor is followed.
- A collaboration feed and an agent run's events are event streams, which the client refuses as methods. Open them with `createCollabTransport` or `createAgentTransport` from `@mountaya/client/events`. An agent run's `AgentMessageDeltaEvent`s are a live preview: a turn the server retries may stream only part of its text, or none, so show the `message` event that follows them, which carries the text whole, in their place.
- `mountaya.tiles` binds the specification routes only. A tile route is a URL template for the map library: `spec.data.sources[0].tiles`.
- Each method's doc comment names the publishable-key scope it needs, so a `403` says which scope to enable.

## Selecting Data API fields

The Data API is GraphQL and you never write a query. Each method sends a generated full-selection document. Pass `select` to ask for less:

```ts
const { routes } = await mountaya.data.directions(
  { activity: "HIKING_AND_TRAIL", waypoints: [[6.8652, 45.9237], [6.9106, 45.901]] },
  { select: { routes: { distance: true, duration: true } } },
);
```

The result type narrows to what was selected. A field that does not exist is a compile error, or a `MountayaSelectionError` thrown before the request leaves when the selection is built dynamically.

Data API calls use persisted queries: the first call for a given document costs two requests against the rate limit, and every call after it costs one small one.

## Errors

| Status | Class | Meaning |
| --- | --- | --- |
| 400 | `MountayaBadRequestError` | The request itself |
| 401 | `MountayaAuthenticationError` | A key the API does not know, a missing or expired session token, or, on a call that acts as a member, a token minted without `user_id` |
| 402 | `MountayaBillingError` | A fact about the organization's agreement or its billing details: see the `mountaya-auth` skill |
| 403 | `MountayaForbiddenError` | A missing scope, a page outside the allowed domains, a resource outside the key's organization, or a member the token names without the role |
| 404 | `MountayaNotFoundError` | No such resource visible to this credential |
| 405 | `MountayaMethodNotAllowedError` | No such method on that path |
| 409 | `MountayaConflictError` | A collision. `error.metadata` names what it collided with. A state of an itinerary's chain that forbids the write (merging the last segment, deleting one inside the chain, grouping one of another group) is one too |
| 409 coded `IDEMPOTENCY_KEY_IN_USE` | `MountayaIdempotencyKeyInUseError`, a `MountayaConflictError` | The first request with the key is still running. The client asks again itself for as long as the call's `retry.maxWaitMs` lasts, and raises this once it is spent: send the same call again later with `error.idempotencyKey` |
| 409 coded `IDEMPOTENCY_ANSWER_UNAVAILABLE` | `MountayaIdempotentAnswerUnavailableError`, a `MountayaConflictError` | The opposite of every other 409: the write landed, and its first answer cannot be given again, because it was too large for the API to keep or was a `5xx` answered after the write. Never asked again. `error.answer` carries that answer's `status`, `location` and `etag`: re-read the resource, at `answer.location` where the write created one, rather than send the write under a new key |
| 412 | `MountayaPreconditionFailedError` | A write's `ifMatch` names a tag the resource no longer carries: somebody changed it since you read it. Never retried. `error.etag` is the tag the resource carries now |
| 413 | `MountayaPayloadTooLargeError` | The body is too large |
| 429 | `MountayaRateLimitError` | A per-minute quota or the monthly allowance is spent, a Map Studio limit is reached, or an address had 60 unknown share tokens or too many unknown publishable keys refused within the minute: each names when it lifts in `retryAfter`, and the client waits a short one out itself. Or a ceiling is reached, the seats, published itineraries or zones, or webhook endpoints the agreement allows, the pending invitations or a personal space's itineraries: its `code` reads `LIMIT_REACHED`, `metadata` names the ceiling with what it allows and what is held, it has no `retryAfter`, and the client never retries it |
| 5xx | `MountayaServerError` | The platform |
| a `200` whose `errors` is not empty | `MountayaDataError` | A GraphQL failure from the Data API. A Data API answer with an error status raises the class of that status instead |
| none | `MountayaConnectionError` | No answer: the network, a timeout, a body that broke off |
| none | `MountayaConfigurationError` | The client or the call was built wrong. Thrown before any request |
| none | `MountayaSelectionError` | A `select` naming a field the schema does not have |

All the status classes extend `MountayaApiError`, which carries `status`, `code`, `errors` (the platform's own entries) and, where the answer sent them, `metadata`, `requestId` (its `X-Request-Id`, the one thing to quote to support, which also ends the message), `rateLimit` (the policies it was counted against) and `retryAfter` (the whole seconds its `Retry-After` names: every `429` but a ceiling's sends one, and a `503` or a `409` coded `IDEMPOTENCY_KEY_IN_USE` may). A `MountayaPreconditionFailedError` carries `etag` too. Every error a write that sent an `Idempotency-Key` raises, a `MountayaConnectionError` included, carries it as `idempotencyKey`: send the same call again with it, never with a new one. Each class is built as `(message, status, errors, details)`, `details` being an `ApiErrorDetails` with six members, `etag`, `idempotencyKey`, `metadata`, `rateLimit`, `requestId` and `retryAfter`, each where the answer sent it, and `errorForStatus` picks the class a status maps to, as a test double needs. The base of everything is `MountayaError`.

A `402` states a fact about the organization's agreement or its billing details, and no code fixes it. Every 402 is a `MountayaBillingError`, whatever fact it refused for: show the error's message, which says which fact applies and where it is resolved, and never retry. What each fact means is in the `mountaya-auth` skill:

```ts
import { MountayaBillingError } from "@mountaya/client";

try {
  await mountaya.studio.itineraries.postItineraryPublication({ itinerary_id });
} catch (error) {
  if (error instanceof MountayaBillingError) {
    // Your own notice, which shows error.message.
    return showAgreementNotice(error);
  }
  throw error;
}
```

Where a thrown value may come from a second copy of the package (resolved once as ESM and once as CommonJS, or installed twice), `instanceof` answers false. `isMountayaError` and `isMountayaApiError` classify by the name each class declares and work across copies.

An error's `code`, the first entry's, and each entry's `extensions.code` are an `ErrorCode`: the union of every code the Map Studio API, the Data API and the Tile API declare, so an editor offers each one and a `switch` on it is checked, kept open so a code a later release of the API sends arrives as sent rather than failing. `hasCode` asks every entry, not the first alone, since one refusal may name several codes. The code is reported beside the class rather than choosing it:

```ts
import { isMountayaApiError } from "@mountaya/client";

try {
  await mountaya.studio.itineraries.postItineraryPublication({ itinerary_id });
} catch (error) {
  if (!isMountayaApiError(error)) throw error;
  switch (error.code) {
    case "LIMIT_REACHED":
      // A ceiling: free a place, or change the agreement.
      showAgreementNotice(error);
      break;
    case "UNAUTHORIZED":
      console.warn("Check the credential, or mint a new session token.");
      break;
    default:
      // Any entry, the first or another: one refusal may name several codes.
      if (error.hasCode("VALIDATION_FAILED")) {
        console.warn(error.errors.map((entry) => entry.message).join("\n"));
      }
  }
}
```

A field path is at `entry.extensions.path` on a Data API error, from the root of the input (`["input", "waypoints", 0]`), and at `entry.path` on a Map Studio or Tile API error, from the root of the request (`["request", "body", "name"]`).

## Retries

On by default: two retries after the first attempt, exponential backoff with full jitter, 500 ms base, 30 s ceiling.

- Retried: a `429` whatever the operation, but a ceiling's, coded `LIMIT_REACHED`, which no wait lifts, and `502`, `503`, `504` and network failures (a timed-out attempt included) where the operation is idempotent or the request carried an `Idempotency-Key`, which every write does ([Writes](#writes)). A keyed write's `409` coded `IDEMPOTENCY_KEY_IN_USE` is asked again with the same key, at least a second apart, for as long as `maxWaitMs` lasts; `maxRetries` does not count those repeats.
- Never retried: any other 4xx, a `412` above all, a `409` coded `IDEMPOTENCY_ANSWER_UNAVAILABLE`, a body that broke off after the response arrived, a success whose body is not JSON.
- `Retry-After` is read as whole seconds or an HTTP date and replaces the schedule: the wait is the seconds it names plus up to one second of jitter. Every wait of one call comes out of one budget, `maxWaitMs`, 60 s by default. A wait that does not fit what is left is not taken, and the answer rejects as its status maps: a `429` as `MountayaRateLimitError` carrying `retryAfter`, to schedule your own retry from.

```ts
import { Mountaya } from "@mountaya/client";

const client = new Mountaya({
  credential: { publishableKey: "pk_your_publishable_key" },
  retry: { maxRetries: 3, baseDelayMs: 500, maxDelayMs: 30_000, maxWaitMs: 120_000 },
});

// A search box re-querying on every keystroke wants no retries.
await client.studio.itineraries.getItineraries({ query: { limit: 5 } }, { retry: { maxRetries: 0 } });
```

## Writes

Read-only is the default for an agent. When the user explicitly asks for a write:

```ts
import { Mountaya } from "@mountaya/client";

// The session token was minted with user_id and surface "studio-embedded": every write acts as
// that member, and a write takes no token minted for another surface.
const mountaya = new Mountaya({
  credential: { publishableKey: "pk_your_publishable_key", sessionToken },
});

await mountaya.studio.itineraries.postItinerary({
  body: { activity_id, is_private: true, name: "Tour du Mont Blanc" },
});
```

- The key needs the `studio-embedded` scope, the session token must be minted with `surface: "studio-embedded"` and `user_id` for the member the write acts as (any other surface is a `401`), and that member must be an owner, an admin or a contributor.
- Creating and editing a draft is unmetered, and both need an organization whose agreement includes Map Studio. Publishing (`postItineraryPublication`, and `postZonePublication` for a zone) also needs Map Publishing: a product the agreement does not include is a `MountayaBillingError`, whose facts are in the `mountaya-auth` skill. Publishing is also held to the number of published itineraries, or of published zones, the agreement allows, so confirm it separately: a first publish past that number is a ceiling, a `MountayaRateLimitError` coded `LIMIT_REACHED`, never retried.
- Where the member changes (a sign-in, an account switch), mint a token for the next one: the session is the whole statement of who acts. In React, mount the component that calls `useSessionToken` under a `key` naming the user.
- Every write but `postSession`, `postOrganizationLookup` and the two collaboration signals sends an `Idempotency-Key`, drawn once per call from the runtime's cryptographic random source and the same on every attempt, so a write retried after its answer was lost is answered from the stored answer rather than run again, and a delete asked again answers the `200` the first one did. A runtime with no such source sends no key. A `5xx` answered before the write was made keeps nothing, so the write asked again runs; one answered after the write was made is answered on every repeat with `MountayaIdempotentAnswerUnavailableError`, so the write is made once. To repeat a write yourself (after a reload, from a queue), pass the `idempotencyKey` you used the first time, which every error of the call carries. A key is held 12 hours, the same key with another request is a `400`, and `onResponse` is told `replayed: true` of an answer the API gave again for a key.
- A write can be conditional on the version you read: send the resource's `etag` back as `ifMatch`, and the write lands only if nobody changed the resource since. A stale tag rejects with `MountayaPreconditionFailedError` (`412`), never retried: read again and decide what the write should be now. Without `ifMatch` a write replaces what is there.
- A `409` on a write to an itinerary someone else is editing carries `error.metadata.holder`. Do not retry it blindly.
- Never call `deleteItinerary` or one of its siblings on inference. Name the resource back to the user first.

```ts
import { MountayaPreconditionFailedError } from "@mountaya/client";

const { data: itinerary } = await mountaya.studio.itineraries.getItinerary({ itinerary_id });

try {
  await mountaya.studio.itineraries.patchItinerary({
    body: { name: "Tour du Mont Blanc, reversed" },
    ifMatch: itinerary.etag,
    itinerary_id,
  });
} catch (error) {
  if (!(error instanceof MountayaPreconditionFailedError)) {
    throw error;
  }
  // Somebody changed it since it was read: read it again before writing.
}
```

## Running an organization

The admin unit's organization, billing and usage operations are a server's or an admin tool's, and a write among them is made only when the user asks, as [Writes](#writes) says. What their types, exported from `@mountaya/client/admin`, hold that code must know, beyond what https://docs.mountaya.com/en/sdks/typescript/admin/ shows:

- `new MountayaAdmin(mountaya).organizations.postOrganization({ body })` takes an `OrganizationCreateParams`, whose `terms_accepted` is required and must be `true`: it states that the user the session token names accepts Mountaya's Terms of Service on the new organization's behalf and confirms that it acts for business purposes, and Mountaya keeps a dated record of it. Send it only once that user has accepted in your own interface. `false` is a `MountayaBadRequestError`, and nothing is created.
- `OrganizationSubscription` carries `ended_at`, a `Date`, and `end_reason`, a `SubscriptionEndReason` (`"requested"`, `"payment-failed"` or `"payment-disputed"`), both `null` while the subscription runs. One whose payments still fail after every retry ends `"payment-failed"`, before its `current_period_end_at`, with a final invoice for the requests made since the last one.
- `SubscriptionDiscount.covers_through` is the last day of usage, in UTC, a repeating discount covers, and its `ends_at` the start of the day after it. `PromotionCodePreview` carries `duration_in_months` and `covers_through`, what a code would cover were the subscription opened now, so a page can say so before the card is added.
- Each `UsageDataPoint` and `UsageTilePoint` names the SDK behind its figure, `client_name`, a `UsageClientName` (`"sdk-typescript"`, `"sdk-swift"`, `"sdk-kotlin"`, `"sdk-dart"` or `"unknown"`), and that SDK's `client_version`, as its requests named them in `X-Mountaya-Client`. Neither changes what counts.
- Every billing period is the calendar month in UTC, so a spent monthly allowance renews on the 1st. What the usage report holds and how the organization is billed are the `mountaya-auth` skill's.
- A test double that builds these types itself names every field they require: `terms_accepted`, `ended_at` and `end_reason`, `covers_through`, and `client_name` beside `client_version`.

## Client options

```ts
import { Mountaya } from "@mountaya/client";

new Mountaya({
  credential: { publishableKey: "pk_your_publishable_key" },
  language: "fr", // Accept-Language: the platform localizes its error messages
  // Per attempt, until the response arrives. An operation waits for its own budget plus five
  // seconds where that is longer: 35 s on most, the Data API's included, and 60 s on an
  // import. A call's own timeoutMs stands over both.
  timeoutMs: 30_000,
  baseUrls: { rest: "http://localhost:8080" },
  // Told of every answer, a success's included: what it was counted against and its request id.
  onResponse: ({ operationId, rateLimit, requestId, status }) => {
    const minute = rateLimit?.policies.find(({ name }) => name === "minute");
    if (minute?.remaining === 0) {
      console.warn(`${operationId} (${status}, request ${requestId}) spent the minute`);
    }
  },
});
```

The client reads the rate-limit fields an answer carries (the `mountaya-auth` skill names them) into `rateLimit`, on every error and on `onResponse`, for observing and never for steering: it delays no request on them. `parseRateLimit(headers)` reads them off an answer the client did not make, a tile a map library fetched for instance.

| Surface | Default host |
| --- | --- |
| `rest` | `https://api.mountaya.com` |
| `tiles` | `https://tiles.mountaya.com` |
| `data` | `https://data.mountaya.com` |

`SCHEMA_VERSION`, exported by `@mountaya/client`, names the contract tag the client was generated from.

## React bindings

```bash
npm install @mountaya/client-react @mountaya/client @tanstack/react-query react
```

```tsx
import { type ReactNode, useState } from "react";
import { Mountaya } from "@mountaya/client/browser";
import { MountayaProvider, useSessionToken } from "@mountaya/client-react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

const queryClient = new QueryClient();

// Your endpoint mints with the secret key and answers { token, expires_at, user_id }.
const mintSession = async () => {
  const response = await fetch("/api/mountaya-session");
  if (!response.ok) {
    throw new Error(`The session endpoint answered ${response.status}.`);
  }

  return response.json();
};

const Session = ({ children }: { children: ReactNode }) => {
  const { session } = useSessionToken({ mint: mintSession });
  // One client for the component's life: a refresh reaches the next request with nothing rebuilt.
  const [mountaya] = useState(
    () =>
      new Mountaya({
        credential: { publishableKey: "pk_your_publishable_key", sessionToken: session },
      }),
  );

  return <MountayaProvider client={mountaya}>{children}</MountayaProvider>;
};

export const App = ({ children }: { children: ReactNode }) => (
  <QueryClientProvider client={queryClient}>
    <Session>{children}</Session>
  </QueryClientProvider>
);
```

- `useSessionToken({ mint })` returns `session`, `token`, `getToken`, `error`, `isLoading`, `expiresAt` and `refresh`, and refreshes before expiry, including when a laptop wakes or the page becomes visible again. Hand `session` to the client, built once: a request made before the first token waits for it, and every read of this package holds until that token names its user, so each is sent once. Pass `enabled: false` while signed out.
- Resource hooks such as `useItinerary`, `useCollection` and `useZone` read through the provider and answer the record.
- `useMountayaQuery("rest", "getItinerary", { itinerary_id })` reads any operation by its name and arguments, and answers the operation's body (`data?.data.name`). On the Data API, `options.request.select` narrows the answer and is part of the key. A read that combines calls is `useMountayaCustomQuery(key, fn)` under a key from `useMountayaKeys`.
- Query retries are off by default in this package, because the client beneath already retries.
- A Server Component that needs one of this package's functions imports it from `@mountaya/client-react/query`.

## Traps to avoid

- Writing the class name with `API` in capitals. It is `MountayaApiError`, and the guard is `isMountayaApiError`.
- Passing a share token beside a publishable key and expecting the share link's reach. A share token replaces the key.
- Passing the session token as a string in a long-lived client. Every call after it expires rejects with `MountayaAuthenticationError`.
- Building the client on `getToken` rather than `session`. A request made before the first mint goes out under the key alone, and reads the published itinerary in place of the draft.
- Using one `{ secretKey }` client for everything. It authenticates `postSession` alone.
- Reading `result.data` on a Data API call, or `result.name` on a Map Studio call.
- Calling `new Date(itinerary.updated_at)`. It is already a `Date`.
- Mixing versions of the `@mountaya/*` packages. Peers are pinned exactly and the install fails with `ERESOLVE`.
- Hand-editing a `*.gen.ts`. The wire surface comes from https://github.com/mountaya/schemas.
- Reading the class of a `402` as the reason. Every 402 is a `MountayaBillingError` whatever it refused for: read the message, and the `mountaya-auth` skill for what each fact means.
- Answering a `402` in code: a retry, a redirect, a payment form. Show the message, which says where the organization resolves it.
- Reading only `error.code` where any entry may carry the code you look for. `code` is the first entry's: ask `error.hasCode(...)`, and keep a `default` in a `switch` on an `ErrorCode`, since the set is open.
- Expecting `timeoutMs` to bound the whole retry sequence. It bounds each attempt.
- Retrying a `412`. It says the resource changed since it was read: read it again and decide.
- Handing one `idempotencyKey` to two different writes. The second is a `400`; the client draws a fresh key for every call you do not hand one.
- Writing `terms_accepted: true` into code that creates an organization before its user has accepted the Terms of Service. It records that user's dated acceptance on the organization's behalf: ask for it first.
- Rendering an agent run's deltas as the turn's final text. A retried turn may stream only part of it: the `message` event carries it whole.
- Calling a collaboration feed or an agent run's events as a method. The client refuses it before sending: open it from `@mountaya/client/events`.
- Reaching for `mountaya.admin`. The client has no such member: the organization's operations, minting a session token and receiving webhooks are the admin unit's, `new MountayaAdmin(mountaya)` and `constructWebhookEvent` from `@mountaya/client/admin`, and the types only they reach (`Membership`, `PublishableKey`, `WebhookEndpoint` and the rest) are exported there too. The organization lookup alone is the core's, `mountaya.studio.organizations.postOrganizationLookup`.
