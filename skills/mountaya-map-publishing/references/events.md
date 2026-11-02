# The postMessage protocol

Read this before switching an embed's content at runtime, reacting to its load, or renewing its session token. The protocol is four messages: two commands in, two events out. Verify field lists against https://docs.mountaya.com/en/map-publishing/events/.

## Contents

1. [Command: mountaya:setItinerary](#command-mountayasetitinerary)
2. [Event: mountaya:ready](#event-mountayaready)
3. [Session tokens: mountaya:requestSessionToken and mountaya:setSessionToken](#session-tokens-mountayarequestsessiontoken-and-mountayasetsessiontoken)
4. [A switcher in React](#a-switcher-in-react)
5. [Traps to avoid](#traps-to-avoid)

## Command: mountaya:setItinerary

Post it to the iframe's `contentWindow` to show another itinerary without reloading.

```ts
const iframe = document.querySelector<HTMLIFrameElement>("#mountaya");
iframe?.contentWindow?.postMessage(
  { type: "mountaya:setItinerary", itineraryId: "b61e7f93-fa79-4326-9a30-937e53d110c6" },
  "https://app.mountaya.com",
);
```

| Field | Type | Notes |
| --- | --- | --- |
| `type` | `"mountaya:setItinerary"` | Required |
| `itineraryId` | string or `null` | Required, never left out: a message without it is refused. `null` shows no itinerary, so the embed shows the base map alone, or on a collection embed the whole collection, framed again |
| `terrain` | string | Optional basemap slug |
| `withOverlays`, `withTerrains` | string[] or `null` | Optional lists of slugs. `null` leaves the current list unchanged, as omitting it does |
| `withDirectionsControl`, `withDownloadControl`, `withNavigationControl`, `withOverlaysControl`, `withPreferencesControl`, `withProfileAnalysis`, `withProfileCharacteristics`, `withProfileElevation`, `withProfilePaceControl`, `withStreetviewControl` | boolean | Optional |

A field you include is applied. A field you omit leaves the embed's current state unchanged. Overrides are held to the organization's safety rules exactly as URL parameters are: a capability locked off stays off, and the overlay list is held to the organization's overlay allowlist (the `with_overlays` safety rule). No safety rule caps the terrains.

Ask the user before sending `withOverlays`, `withTerrains` or `terrain`: each one makes the embed load more tiles.

## Event: mountaya:ready

The embed posts it each time the map settles: on the initial load, after every `mountaya:setItinerary`, when a load ends in an error, and once more when the embed rebuilds its map with the page's first session token. It rebuilds only where it had already read without that token: with another `session_token` the `src` carried, or with none, where the page left its first ask unanswered.

| Field | Type | Notes |
| --- | --- | --- |
| `type` | `"mountaya:ready"` | Key the handler on it |
| `error` | `"timeout"`, `"not_found"` or `null` | Always present. `null` on a clean load |
| `bounds` | `[west, south, east, north]` or `null` | The framed content's own extent in WGS 84, not the padded viewport: the itinerary's, or a collection embed's itineraries (then `itineraryId` is `null`). `null` when nothing frames the view or the load failed |
| `itineraryId` | string or `null` | The active itinerary |
| `terrain` | string | The resolved basemap slug |

```ts
window.addEventListener("message", (event: MessageEvent) => {
  if (event.origin !== "https://app.mountaya.com") {
    return;
  }
  if (event.data?.type !== "mountaya:ready") {
    return;
  }
  if (event.data.error) {
    console.error("Mountaya embed failed:", event.data.error);
    return;
  }

  console.log("Map ready, bounds:", event.data.bounds);
});
```

## Session tokens: mountaya:requestSessionToken and mountaya:setSessionToken

A framed embed asks the framing page for a token when the organization sets `require_session_token` or the `src` carries a `session_token`, since only the integrator's server can mint one. The embed wizard's preview never asks.

| Message | Direction | Payload |
| --- | --- | --- |
| `mountaya:requestSessionToken` | Embed to page, as it loads (even when the `src` carried a token), one minute before the `expires_at` of each answer, and again after an unanswered ask | None. Posted with a wildcard target, so check `event.origin` |
| `mountaya:setSessionToken` | Page to embed, posted to `https://app.mountaya.com` alone | `token` and `expiresAt`, the `token` and `expires_at` that `POST /v1/sessions` answered |

The snippet the embed wizard copies carries a script that answers from the integrator's endpoint, `/api/mountaya-embed-session` by default. The embed sends the new token with its next request, tiles included, without reloading. Until the page first answers it sends the `src`'s token, and an embed whose `src` carries none waits for that answer, for at most 10 seconds, before it reads anything under the key. An embed that read with the `src`'s token reads everything again once the first answer lands, the base map included, so a `src` token that expired before the embed loaded holds the map up only until then.

## A switcher in React

```tsx
import { useEffect, useRef, useState } from "react";

const ORIGIN = "https://app.mountaya.com";

const ITINERARIES = [
  { id: "bb908a79-dcc1-4db2-aba8-7238dd8f15fc", label: "Alpine traverse" },
  { id: "1b2a36f4-2ef4-49bc-89db-814ee7de3ebc", label: "Lake loop" },
];

export function ItineraryPicker() {
  const ref = useRef<HTMLIFrameElement>(null);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    const handler = (event: MessageEvent) => {
      if (event.origin !== ORIGIN || event.data?.type !== "mountaya:ready") {
        return;
      }
      setReady(true);
    };

    window.addEventListener("message", handler);
    return () => window.removeEventListener("message", handler);
  }, []);

  const select = (itineraryId: string) => {
    ref.current?.contentWindow?.postMessage({ type: "mountaya:setItinerary", itineraryId }, ORIGIN);
  };

  return (
    <div>
      <nav>
        {ITINERARIES.map((itinerary) => (
          <button
            key={itinerary.id}
            type="button"
            disabled={!ready}
            onClick={() => select(itinerary.id)}
          >
            {itinerary.label}
          </button>
        ))}
      </nav>
      <iframe
        ref={ref}
        src="https://app.mountaya.com/studio/embed?publishable_key=pk_your_publishable_key&terrain=topo"
        title="Mountaya map"
      />
    </div>
  );
}
```

The buttons stay disabled until the first `mountaya:ready`, so no command is posted too early.

## Traps to avoid

- Passing the full embed URL, or `"*"`, as the `postMessage` target origin. Pass `https://app.mountaya.com`.
- Trusting a `mountaya:ready` without checking `event.origin`. It is posted with a wildcard target.
- Testing for the absence of the `error` key. It is always there; test its value.
- Reading `bounds` as the visible viewport. It is the framed itinerary's or collection's extent.
- Writing snake_case fields in a message. Messages are camelCase.
- Sending `mountaya:setRoute`, or any other `mountaya:` type. Only the four messages above are public.
- Posting `mountaya:setSessionToken` to `"*"`. It carries a credential: target `https://app.mountaya.com`.
- Renewing the token on a fixed five-minute timer. Wait for `mountaya:requestSessionToken`, which the embed sends from `expiresAt`.
- Posting a command on page load. Wait for the ready event, or for the iframe's own `load` event.
- Assuming only your own code can drive the embed. Any script running on the host page can post a command to the iframe, so treat content switching as reachable by third-party scripts on that page.
