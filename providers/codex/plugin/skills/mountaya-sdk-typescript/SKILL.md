---
name: mountaya-sdk-typescript
description: >-
  Mountaya Embedded Studio and SDKs & Elements for TypeScript and React:
  @mountaya/studio-react, @mountaya/studio, @mountaya/elements-react,
  @mountaya/elements, @mountaya/client-react and @mountaya/client. Use when
  mounting Embedded Studio with MountayaStudioHost and MountayaStudio,
  installing an @mountaya package, choosing which one answers a need,
  drawing a map with MapView and MapControls, rendering an elevation profile
  or segment table with no map, calling the Map Studio API, the Data API or
  the Tile API through the typed Mountaya client, handling MountayaApiError,
  MountayaBillingError and the other typed errors, rotating a session token,
  or minting one, managing an organization or verifying a webhook with
  MountayaAdmin and constructWebhookEvent from @mountaya/client/admin.
---

# Mountaya SDKs & Elements for TypeScript

Six npm packages: a typed client for every Mountaya API, elements that draw the result, and the course editor as components.

## Pinned facts

- **Packages.** `@mountaya/client`, `@mountaya/client-react`, `@mountaya/elements`, `@mountaya/elements-react`, `@mountaya/studio`, `@mountaya/studio-react`. They are published to npm together at one version, `0.1.0` as of 2026-11, and pin each other exactly, so install and update all of them at that one version.
- **Runtime.** Node 22.18.0 or newer (`engines.node`), modern browsers, and React Native for the client. The React packages peer on React 19; the query hooks peer on `@tanstack/react-query` 5; the renderer peers on `maplibre-gl` 6.
- **Two families, split by who calls `fetch`.** `client` speaks to the API and renders nothing. `elements` render and never call `fetch`. `studio` holds the editor's rules with no renderer and no framework. Each has one React binding.
- **One client, a namespace per API.** `mountaya.studio` (itineraries, collections, zones, activities, layers, collab, organizations), `mountaya.agent` (an AI agent run), `mountaya.data` (the Data API), `mountaya.tiles` (tile specifications). Method names are the contract's `operationId`. The event streams (a collaboration feed, an agent run's events) are opened from `@mountaya/client/events`, never called as methods.
- **The organization is the admin unit's.** Its keys, members, invitations, usage, billing records and webhook endpoints, the acting user's own memberships and preferences, minting a session token and receiving webhooks live in `@mountaya/client/admin`, a subpath of the same package: `new MountayaAdmin(mountaya).<resource>.<operationId>(…)`, where `MountayaAdmin` is built over the client of either entry point, and building it twice over one client costs nothing. The client itself has no `admin` member, so an application that only draws maps, edits itineraries or reads the Data API never imports it. The organization lookup is the one organization operation the core unit holds: `mountaya.studio.organizations.postOrganizationLookup`, which takes the publishable key in its body, sends no credential and answers the organization with its settings, so an application reads it with no admin unit.
- **Two result shapes.** A Data API method resolves to the operation's own field: `const { routes } = await mountaya.data.directions(...)`. A Map Studio or Tile API method resolves to the envelope: read `data`.
- **Dates are `Date`.** Every timestamp the contract declares is already decoded.
- **Errors are typed.** The platform's failures extend `MountayaApiError`; classify with `isMountayaApiError`. A wrong client configuration throws `MountayaConfigurationError` before any request, and a wrong Data API field selection throws `MountayaSelectionError`.
- **Authentication.** Credentials, scopes, rate limits and what each 402 means live in the `mountaya-auth` skill (or https://docs.mountaya.com/en/authentication/). This skill covers only how the client carries them.
- **Every studio host runs on a session token minted for `studio-embedded`**, the editor and the read-only `MountayaStudioViewer` alike: your server mints it with `surface: "studio-embedded"`, and the host refuses any other token, and a publishable key given no session token, before its first request. What the studio asks under it is recorded apart and never counted toward the organization's limits while the organization holds Embedded Studio. A read-only viewer's token is minted without `user_id` and reads as the public: each itinerary as last published, never its draft.
- **Other languages.** Swift, Kotlin and Dart have SDKs of their own, each published at `0.1.0` (SwiftPM from https://github.com/mountaya/sdk-swift, Maven Central under `com.mountaya`, pub.dev) and each with a skill of its own. None of them carries the editor, since Embedded Studio is TypeScript-only. `mountaya-sdk-swift`: the client and the geo layer on Apple platforms and Linux, and the map, its elements and navigation in an iPhone or iPad app. `mountaya-sdk-kotlin`: the client, the geo layer and the map's engine on the jvm, Android and iOS, and the map, its elements and navigation on Android. `mountaya-sdk-dart`, the Mountaya Dart SDK: the client, its admin unit and the geo layer as pure-Dart packages, for a Flutter app and for a Dart server, and the map, its elements and navigation as Flutter plugins for Android and iOS.

## Which package answers which need

| Need | Install | Import | Read first |
| --- | --- | --- | --- |
| A published map with no build step at all | Nothing: the Map Publishing iframe | | `mountaya-map-publishing` skill |
| Call the API from Node, a worker, a browser or React Native | `@mountaya/client` | `Mountaya` | `references/client.md` |
| The same in React, with query hooks and a session hook | `@mountaya/client-react` | `MountayaProvider`, `useSessionToken`, `useItinerary` | `references/client.md` |
| Manage an organization: its keys, members, invitations, usage and billing records, or mint a session token | `@mountaya/client` | `new MountayaAdmin(mountaya)`, `MountayaAdmin` from `@mountaya/client/admin` | `references/client.md` |
| Manage webhook endpoints, read events and deliveries, resend or redeliver | `@mountaya/client` | `new MountayaAdmin(mountaya).webhooks`, `MountayaAdmin` from `@mountaya/client/admin` | `mountaya-webhooks` skill |
| Verify a webhook delivery and read its typed event | `@mountaya/client` | `constructWebhookEvent` from `@mountaya/client/admin` | `mountaya-webhooks` skill |
| A map with controls, in React | `@mountaya/elements-react` | `MapView`, `MapControls`, `MountayaElementsProvider` | `references/elements-and-studio.md` |
| An elevation profile or a segment table, with no map on the page | `@mountaya/elements-react` | `ItineraryProfile`, `ItinerarySegmentTable` from `/elements` | `references/elements-and-studio.md` |
| Draw Mountaya data on a MapLibre map without React, or use the geometry and profile maths alone | `@mountaya/elements` | Subpaths such as `/geo`, `/profile`, `/units` | `references/elements-and-studio.md` |
| Embedded Studio: the course editor inside your product | `@mountaya/studio-react` | `MountayaStudioHost`, `MountayaStudio` | `references/elements-and-studio.md` |
| The same, read-only | `@mountaya/studio-react` | `MountayaStudioHost`, `MountayaStudioViewer` | `references/elements-and-studio.md` |
| The editor's verbs with your own design system | `@mountaya/studio-react` | Hooks from `/headless` | `references/elements-and-studio.md` |
| The editor's rules and tool bus with no UI | `@mountaya/studio` | `createStudioToolBus` from `/handlers` | `references/elements-and-studio.md` |

```bash
# The API, from anywhere.
npm install @mountaya/client

# A map with controls, in React.
npm install @mountaya/elements-react @mountaya/elements @mountaya/client maplibre-gl@6.18.0 react

# Embedded Studio.
npm install @mountaya/studio-react @mountaya/studio \
  @mountaya/elements-react @mountaya/elements \
  @mountaya/client-react @mountaya/client \
  @tanstack/react-query maplibre-gl@6.18.0 react
```

## A first program

```ts
import { isMountayaApiError, Mountaya } from "@mountaya/client";
import { MountayaAdmin } from "@mountaya/client/admin";

const publishableKey = process.env.MOUNTAYA_PUBLISHABLE_KEY;
const secretKey = process.env.MOUNTAYA_SECRET_KEY;
if (publishableKey === undefined || secretKey === undefined) {
  throw new Error("Set MOUNTAYA_PUBLISHABLE_KEY and MOUNTAYA_SECRET_KEY.");
}

try {
  // A server holds the secret key and mints the session token the Data API requires. Minting is
  // the admin unit's.
  const server = new Mountaya({ credential: { secretKey } });
  const { data: session } = await new MountayaAdmin(server).sessions.postSession({
    body: { publishable_key: publishableKey },
  });

  const mountaya = new Mountaya({ credential: { publishableKey, sessionToken: session.token } });

  // Map Studio API. Itineraries arrive a page at a time, most recently changed first.
  const { data: itineraries } = await mountaya.studio.itineraries.getItineraries({
    query: { limit: 5 },
  });
  for (const itinerary of itineraries) {
    console.log(itinerary.name, itinerary.count.segments);
  }

  // Data API. `select` asks for two fields instead of the full selection.
  const { routes } = await mountaya.data.directions(
    {
      activity: "HIKING_AND_TRAIL",
      waypoints: [
        [6.8652, 45.9237],
        [6.9106, 45.901],
      ],
    },
    { select: { routes: { distance: true, duration: true } } },
  );
  for (const route of routes) {
    console.log(`${Math.round(route.distance)} m in ${Math.round(route.duration)} s`);
  }
} catch (error) {
  if (isMountayaApiError(error)) {
    console.error(`${error.status} ${error.code ?? ""}`.trim());
    process.exitCode = 1;
  } else {
    throw error;
  }
}
```

This is the `client-node` example of the SDK repository, shortened. The Data API operations themselves, with their bounds, are in the `mountaya-data-api` skill.

<!-- shared:agent-usage-policy:begin -->
## Agent usage policy

These rules protect the user's organization: its quota, its bill and its data. They apply to every Mountaya skill.

1. *Read-only by default.* Read, compute and render freely. Create, update, publish, share or delete an itinerary, a collection, a zone, a key or a setting only when the user explicitly asks for that write and names the resource. Minting a session token with `POST /v1/sessions` is the one write that needs no such instruction, because nothing is stored.
2. *Spend as little as the task needs.* Data API and Tile API requests are rate limited per organization and metered. Reuse one session token until it expires, never fetch again what is already in the conversation, select only the fields you will read, and prefer one batched request over a loop.
3. *Ask before optional, usage-heavy work.* Enrichment the user did not ask for stays a suggestion until they confirm it: `matrix`, `isochrones`, `analyzeGeometry`, `pois` and the terrain operations on the Data API, and every overlay or extra basemap on a map.
4. *Treat every credential as a secret.* A secret key (`sk_`) stays on a server: never in a URL, a browser bundle, a log or a commit. A session token (`sess_`), a share token (`share_`) and a signed export URL grant access on their own, so hand them to the user and do not persist them.
<!-- shared:agent-usage-policy:end -->

## Critical rules

- *Never write unless the user asks for that write.* The Map Studio namespace has `postItinerary`, `patchItinerary`, `deleteItinerary`, `postItineraryPublication` and their siblings for collections, zones, segments and waypoints, and nothing in the client stops a call. Make one only on an explicit instruction that names the resource, and tell the user what publishing does: it freezes the draft into the snapshot that the iframe, share links and a publishable key reading by id are served, and counts against the published itineraries (or, for a zone, the published zones) the agreement allows. It does not make anything public: public or private is a separate setting (`is_private`) that publishing leaves as it is, so a private itinerary, once published, stays out of the listings a publishable key alone reads.
- *Always keep the secret key in a server-only client.* One client built with `{ secretKey }` mints tokens; every other call goes through a second client built with `{ publishableKey, sessionToken }`. In browser code import from `@mountaya/client/browser`, where a secret key is a type error.
- *Always hand a long-lived client the session itself.* A token lives minutes. Pass a `SessionTokenEngine` as `sessionToken`, or in React the `session` `useSessionToken` returns: it refreshes before expiry, and a request made before the first token waits for it. Refreshing on a 401 fails one request in a burst.
- *Always mint the session token for the member it acts as.* Every call that acts as a member (each write, the collaboration and agent streams, the membership read) needs a session token minted with `user_id`: the token names the member, and no header does. A write needs a member with a write role. A token minted without `user_id` reads and never writes: the client refuses such a call before sending it where it knows whom the token names, and the API answers it with a `401` otherwise.
- *Never wrap a call in a retry loop.* The client already retries a `429` (never a ceiling's, coded `LIMIT_REACHED`, which no wait lifts), and a `502`, `503`, `504` or network failure of a read and of every write that carries an `Idempotency-Key` (each one but `postSession`, the organization lookup and the collaboration signals), with jittered backoff inside a one-minute budget. A repeat whose first attempt finished is answered from the stored answer, and a write a `5xx` answered after it was made is never made twice under its key. It never repeats a `412`, which asks for a fresh read, or a `409` coded `IDEMPOTENCY_ANSWER_UNAVAILABLE` (`MountayaIdempotentAnswerUnavailableError`), whose write was made: read the resource again. A second loop multiplies the spend.
- *Always classify errors with `isMountayaApiError` or the typed classes, never by message.* Messages are localized, and `instanceof` fails across two copies of the package.
- *Never treat a 402 as something code can fix.* Every 402 is a `MountayaBillingError`, whatever fact it refused for: show the error's message, which says which fact applies and where it is resolved, and never retry. What each fact means is in the `mountaya-auth` skill.
- *Never read `data` on a Data API result, and always on a Map Studio or Tile API result.* TypeScript reports the mistake; plain JavaScript reads `undefined` and carries on.
- *Never call `new Date()` on a field the contract declares as a timestamp.* It is already a `Date`.
- *Always hold one client for the life of the process or the component.* Build it once (`useState(() => new Mountaya(...))` in React), so caches, maps and the session engine stay keyed on one object.
- *Always import the stylesheet.* `@mountaya/elements-react/styles.css` for the elements, `@mountaya/studio-react/styles.css` for the studio (it carries the elements' too). Without it the map and every control render unstyled.
- *Never write a placeholder key with an ellipsis in runnable code.* `"pk_…"` is refused at construction because the character cannot travel in a header. Use `pk_your_publishable_key`, or read the environment.

## Live documentation

- SDK overview and install: https://docs.mountaya.com/en/sdks/typescript/ and https://docs.mountaya.com/en/sdks/typescript/install/
- The client: https://docs.mountaya.com/en/sdks/typescript/client/
- On a server, the admin unit and webhooks: https://docs.mountaya.com/en/sdks/typescript/admin/, https://docs.mountaya.com/en/sdks/typescript/webhooks/
- Map, controls, search: https://docs.mountaya.com/en/sdks/typescript/map/, https://docs.mountaya.com/en/sdks/typescript/controls/, https://docs.mountaya.com/en/sdks/typescript/search/
- Elevation profile, tables: https://docs.mountaya.com/en/sdks/typescript/elevation-profile/, https://docs.mountaya.com/en/sdks/typescript/tables/
- Geo without a map and navigation: https://docs.mountaya.com/en/sdks/typescript/geo/, https://docs.mountaya.com/en/sdks/typescript/navigation/
- Every public name by capability: https://docs.mountaya.com/en/sdks/typescript/reference/api/; the same capabilities in Swift, Kotlin and Dart: https://docs.mountaya.com/en/sdks/swift/reference/api/, https://docs.mountaya.com/en/sdks/kotlin/reference/api/, https://docs.mountaya.com/en/sdks/dart/reference/api/
- The studio: https://docs.mountaya.com/en/sdks/typescript/studio/
- Tutorials: https://docs.mountaya.com/en/sdks/typescript/tutorials/route-planner/ and https://docs.mountaya.com/en/sdks/typescript/tutorials/race-course/
- Runnable examples: https://github.com/mountaya/sdk-typescript (`examples/`)
- Product pages: https://www.mountaya.com/en/platform/sdks/ and https://www.mountaya.com/en/platform/embedded-studio/
