# Elements and Embedded Studio

Read this before drawing a map, an elevation profile or a table with `@mountaya/elements-react`, and before mounting the editor with `@mountaya/studio-react`. Component names, props and entry points are a snapshot of version `0.2.0` taken 2026-12. Each package's README carries its generated export and prop tables: verify there, or at https://docs.mountaya.com/en/sdks/typescript/.

## Contents

1. [Entry points and what each one brings](#entry-points-and-what-each-one-brings)
2. [A map](#a-map)
3. [An itinerary on the map, under a rotating session token](#an-itinerary-on-the-map-under-a-rotating-session-token)
4. [A profile or a table with no map](#a-profile-or-a-table-with-no-map)
5. [Embedded Studio](#embedded-studio)
6. [The editor's verbs with your own markup](#the-editors-verbs-with-your-own-markup)
7. [Traps to avoid](#traps-to-avoid)

## Entry points and what each one brings

| Import from | Brings a renderer | Take it when |
| --- | --- | --- |
| `@mountaya/elements-react` | Yes, MapLibre through `@mountaya/elements` | Rendering a map: `MapView`, `MapControls`, the panels |
| `@mountaya/elements-react/elements` | No | `ItineraryProfile`, `ItinerarySegmentTable`, `ItineraryWaypointTable` in a dashboard or a report |
| `@mountaya/elements-react/headless` | No | Supplying the context without drawing a map: `MountayaElementsProvider` and the hooks over it |
| `@mountaya/elements-react/editor` | Yes, plus the drawing engines | Driving a map through the `MapClient` a tool bus commands: `ViewerMapView` (draws, refuses every edit) or `EditorMapView` (edits too). Install `terra-draw`, `terra-draw-maplibre-gl-adapter` and `@maplibre/maplibre-gl-directions` beside it |
| `@mountaya/elements` subpaths (`/geo`, `/profile`, `/units`, `/style`, `/data`, `/icons`, `/search`, `/camera`, `/layers`, `/i18n`, `/timezone`) | No | The maths and formatting alone, in Node, a worker or a server render |
| `@mountaya/studio-react` | Yes, and the design system | The assembled editor, or its surfaces arranged your way |
| `@mountaya/studio-react/headless` | No design system | The editor's state and actions as hooks |
| `@mountaya/studio` | No | The editor's rules, tool contracts and stores, with no UI |

`maplibre-gl` is constructed for you. You never call its constructor and never write a tile `transformRequest`: the map derives one from the client it is given, which carries the credential, the tile origin allowed to receive it and the language.

The map's tile worker is published beside `@mountaya/elements`, built from `maplibre-gl` 6.20.0, the release the install lines name. Vite 8's development server and the package's files served as published, from a CDN, find it with nothing written: an application that wrote an `optimizeDeps` entry or a `setWorkerUrl` call for either removes it. A bundler that resolves no asset is told so once in development, with the `setWorkerUrl` call that serves the worker from an address of your own.

`@mountaya/elements-react` brings no design system. `@mountaya/studio-react` brings Mantine as a dependency, so `npm install @mantine/core` is not a step you take.

## A map

```bash
npm install @mountaya/elements-react @mountaya/elements @mountaya/client maplibre-gl@6.20.0 react
```

```tsx
import { Mountaya } from "@mountaya/client/browser";
import { MapControls, MapView } from "@mountaya/elements-react";
import "@mountaya/elements-react/styles.css";

const client = new Mountaya({ credential: { publishableKey: "pk_your_publishable_key" } });

export const Map = () => (
  <MapView center={[6.86, 45.83]} client={client} zoom={12}>
    <MapControls compass geolocate layers preferences zoom />
  </MapView>
);
```

A map with nothing on it is `<MapView center={[6.86, 45.83]} client={client} zoom={12} />` alone. Controls placed inside `MapView` sit on the map and read it with nothing else to write: `MapView` renders its children once the map is ready, under a provider that states the map and the client. A control placed outside the map, in your own sidebar, reads the map from a `MountayaElementsProvider` you mount, handed the map `onReady` gives back. `MapView` sizes itself to its container, so give the container a height.

The key needs the `tiles` scope, because the map is drawn from your own pages. The map reads its layer catalog from the Tile API's `GET /v1/tile-layers` under that scope, and draws its base map through the Tile API too: no key of Mountaya's base-map provider is involved, and the catalog lists only the overlays the organization's allowlist admits.

## An itinerary on the map, under a rotating session token

```tsx
import { useEffect, useState } from "react";

import { Mountaya } from "@mountaya/client/browser";
import { useSessionToken } from "@mountaya/client-react";
import { MapControls, MapView, useMountayaMap } from "@mountaya/elements-react";

// Minting takes the secret key, so your server does it: this endpoint calls POST /v1/sessions
// with { publishable_key } and returns the { token, expires_at, user_id } it receives.
const mintSession = async () => {
  const response = await fetch("/api/mountaya-session");
  if (!response.ok) {
    throw new Error(`The session endpoint answered ${response.status}.`);
  }

  return response.json();
};

// Placed inside MapView, it reads the map it is drawn on and draws the itinerary there.
const DrawnItinerary = ({ itineraryId }: { itineraryId: string }) => {
  const map = useMountayaMap();

  useEffect(() => {
    if (map === null) {
      return;
    }

    // One call draws the itinerary and frames it. Aborting withdraws it, so an itinerary no
    // longer on screen is neither drawn nor framed.
    const drawing = new AbortController();
    map
      .setItinerary(itineraryId, {
        fit: { duration: 0, maxZoom: 15, padding: 48 },
        signal: drawing.signal,
      })
      .catch((error: unknown) => {
        if (!drawing.signal.aborted) {
          console.error(error);
        }
      });

    return () => drawing.abort();
  }, [itineraryId, map]);

  return null;
};

export const ItineraryMap = ({
  itineraryId,
  publishableKey,
}: {
  itineraryId: string;
  publishableKey: string;
}) => {
  const { session } = useSessionToken({ mint: mintSession });
  // One client for the component's life, built over the session: a request made before the first
  // token waits for it, and a refresh reaches the next tile and the next read with nothing rebuilt.
  const [mountaya] = useState(
    () => new Mountaya({ credential: { publishableKey, sessionToken: session } }),
  );

  return (
    <MapView client={mountaya} onError={(error) => console.error(error.message)}>
      <MapControls compass geolocate layers preferences zoom />
      <DrawnItinerary itineraryId={itineraryId} />
    </MapView>
  );
};
```

The `elements-react-map` example of the SDK repository is the runnable version. Drop the session token when the map only has to show published content. `useSessionToken` also returns `isLoading`, true until the first mint lands, for a host that wants a spinner.

## A profile or a table with no map

```tsx
import { ItineraryProfile } from "@mountaya/elements-react/elements";
import { MountayaElementsProvider } from "@mountaya/elements-react/headless";
import "@mountaya/elements-react/styles.css";

<MountayaElementsProvider client={client}>
  <ItineraryProfile
    itineraryId="b61e7f93-fa79-4326-9a30-937e53d110c6"
    stats={["distance", "ascent", "descent", "elevation"]}
    units={{
      language: "fr",
      length: "metric",
      pace: "per-time",
      slope: "percentage",
      temperature: "celsius",
    }}
  />
</MountayaElementsProvider>;
```

```tsx
import { ItinerarySegmentTable, ItineraryWaypointTable } from "@mountaya/elements-react/elements";

// A cut-off is an instant, and writing one needs the event's time zone, which is yours.
const cutoffTime = new Intl.DateTimeFormat("en", { timeStyle: "short", timeZone: "Europe/Paris" });
const formatCutoffAt = (instant: Date): string => cutoffTime.format(instant);

<ItinerarySegmentTable
  columns={["segment", "profile", "distance", "elevation"]}
  itineraryId="b61e7f93-fa79-4326-9a30-937e53d110c6"
/>;

<ItineraryWaypointTable
  columns={["waypoint", "distance", "elevation", "amenities", "cutoff"]}
  formatCutoffAt={formatCutoffAt}
  itineraryId="b61e7f93-fa79-4326-9a30-937e53d110c6"
/>;
```

- `itineraryId` is the only way data reaches these elements, and one request answers all of it. It needs a `client` on the provider.
- Nothing here needs a canvas, a WebGL context or a tile request, and neither import brings MapLibre.
- A segment table states one row per authored segment. A waypoint table states one row per place per pass.
- An element with no id, or one still resolving, renders its empty state and keeps its layout.
- Without `formatCutoffAt` no cut-off is shown, in the waypoint table, the profile and the waypoint card alike.
- `formatDate(locale, value, options)` and `formatDateRange(locale, start, end, options)` of `@mountaya/elements/i18n` write a date, or a range of two, with the fields the `Intl.DateTimeFormat` options ask for, in the language's own typography: in French the first of a month beside a month written as a word is "1er" ("1er janv. 2027"), the spaces inside a date are no-break spaces, and a range's ends stand either side of a spaced dash ("1er – 31 déc."). Each answers `null` for a value that names no instant or a time zone the runtime does not hold. The map's point readout, the layers panel's time and the studio write their moments through `formatDate`, so a `formatCutoffAt` written with it reads as they do.

## Embedded Studio

Embedded Studio is the course editor running inside your own product, delivered for React by `@mountaya/studio-react`. `MountayaStudioHost` wires the client, the query cache, the design system and every seam; `MountayaStudio` is the editor; `MountayaStudioViewer` is the same thing read-only. There is no iframe.

```bash
npm install @mountaya/studio-react @mountaya/studio \
  @mountaya/elements-react @mountaya/elements \
  @mountaya/client-react @mountaya/client \
  @tanstack/react-query maplibre-gl@6.20.0 react
```

Import the one stylesheet once, where the application mounts. It carries the design system and the whole family, so there is nothing else to import:

```tsx
import "@mountaya/studio-react/styles.css";
```

```tsx
import { useState } from "react";

import { Mountaya } from "@mountaya/client/browser";
import { useSessionToken } from "@mountaya/client-react";
import { frElementsStrings } from "@mountaya/elements/i18n/fr";
import { frStudioStrings } from "@mountaya/studio/strings/fr";
import { MountayaStudio, MountayaStudioHost, type StudioI18nConfig } from "@mountaya/studio-react";

const PUBLISHABLE_KEY = "pk_your_publishable_key";

// English is built in. Every other language is imported from its subpath and handed over once,
// at module scope: the studio's words and the map chrome's.
const french: StudioI18nConfig = {
  language: "fr",
  studioTranslations: { fr: frStudioStrings },
  translations: { fr: frElementsStrings },
};

// Every request the studio makes, its writes, its map and its search, routing and elevation
// profile, takes a session token beside the key, minted for the studio's own surface, and every
// write it makes acts as the member that token names. Minting one needs the secret key, so your
// server does it: the endpoint calls POST /v1/sessions with
// { publishable_key, surface: "studio-embedded", user_id }, user_id being the member signed in,
// read from your own session. The studio refuses a token minted for any other surface.
const mintSession = async () => {
  const response = await fetch("/api/mountaya-session");
  if (!response.ok) {
    throw new Error(`The session endpoint answered ${response.status}.`);
  }

  return response.json();
};

// The session names the member the studio's writes act as: a publishable key belongs to an
// organization, and a token minted without `user_id` leaves the studio read-only.
export const Studio = () => {
  const { session } = useSessionToken({ mint: mintSession });
  // Built once over the session: a request made before the first token waits for it, so the
  // studio's first reads see the drafts, and each refresh reaches the next request.
  const [mountaya] = useState(
    () => new Mountaya({ credential: { publishableKey: PUBLISHABLE_KEY, sessionToken: session } }),
  );

  return (
    <MountayaStudioHost client={mountaya} i18n={french}>
      <MountayaStudio />
    </MountayaStudioHost>
  );
};
```

It follows the `studio-vite` example of the SDK repository. A language asked for and not imported shows English, and says so once in development.

What the key needs: `studio-embedded` for the Map Studio API, plus `data` and `tiles`, because a studio mounted on your own domain routes and searches through the Data API and draws its tiles through the Tile API. See the `mountaya-auth` skill.

**Every studio host runs on a session token minted for `studio-embedded`**, the editor and a read-only `MountayaStudioViewer` alike. It is the only token a `studio-embedded` operation accepts, and the host reads the surface off the token its client carries and refuses any other with a `MountayaConfigurationError` before the studio sends anything. What the studio draws and asks under it, its map's tiles and its Data API requests among them, is recorded as `studio-embedded` usage and never counted toward the organization's limits, allowances or invoice while the organization holds that product (without it, the session counts as `api`), held instead to 300 Data API requests and 6,000 tiles a minute per member and 3,000 and 60,000 per organization. A viewer's token is minted without `user_id`: leave the field out of its mint and keep `surface`. It reads as the public does, exactly what the publishable key alone reaches: each itinerary as it was last published and never its draft, public-only listings, and tiles cut from published content. A viewer that previews drafts takes a token minted for the member who looks.

The Map Publishing iframe needs no such token: it is not an Embedded Studio.

`MountayaStudioHost` refuses at mount, with a `MountayaConfigurationError` and before any request, a studio under a publishable key given no session token, whatever it grants and whatever its `data.persistence`: under a bare key, what it asks would be the organization's own clients' requests. Three hosts mount without a `studio-embedded` session: one stating `data.surface: "embedding"` (the Map Publishing iframe's host, read-only grants only), one whose client carries a share token (a share page), and one under the browser's own session with no key (Mountaya's web application).

A collaboration session sends no signal for a member who only watches: the API refuses each one from a viewer with a `403`. Give `CollabEngine` a `canEdit` answering whether the local user holds a write role on the resource, read before every send; omitted, every signal is sent and a viewer's are refused.

Everything else on the host arrives in a named group:

| Prop | Decides |
| --- | --- |
| `client` | The client every read and write beneath the host runs on |
| `itineraryId` | The itinerary the studio opens. `null` clears it |
| `i18n` | The language, the locale, the word bundles of each language beyond English the page imported |
| `appearance` | The scheme, the density, the `--mtya-*` tokens, the Mantine theme override |
| `behavior` | Handlers, seams, how a destructive action is confirmed, where a notification goes |
| `assets` | Where icons, the relief raster and thumbnails come from |
| `data` | The catalog, the grants, the store, the viewer |
| `plugins` | What a third party adds |

```tsx
import { MountayaStudio, MountayaStudioHost } from "@mountaya/studio-react";

<MountayaStudioHost
  appearance={{
    theme: { primaryColor: "grape" },
    tokens: { "--mtya-accent": "#7048e8", "--mtya-panel-border": "#d0bfff" },
  }}
  client={mountaya}
>
  <MountayaStudio />
</MountayaStudioHost>;
```

Overlays are an organization member's: a studio whose viewer belongs to no organization offers, draws and samples none.

The editor's rules with no UI at all (a Node script, a worker, a server) are a tool bus: `createStudioToolBus()` from `@mountaya/studio/handlers` holds the studio's own verbs, each validated against its contract before its handler runs. The `studio-node` example is a whole program.

An agent helping a user mount the studio writes code. It does not edit that user's itineraries through the studio or the client unless asked.

## The editor's verbs with your own markup

`@mountaya/studio-react/headless` publishes the studio's state and actions with no DOM and no design system. `useSegmentList` and `useSegmentRow` are the same implementation Mountaya's own segment list is built on:

```tsx
import { useSegmentRow } from "@mountaya/studio-react/headless";

const Row = ({ itineraryId, name, segmentId }: SegmentRowProps) => {
  const row = useSegmentRow<HTMLLIElement>({ itineraryId, segmentId, segmentName: name });

  return (
    <li {...row.rowProps}>
      {row.rename.editing ? (
        <input {...row.rename.inputProps} />
      ) : (
        <button onDoubleClick={row.startRename} type="button">
          {name}
        </button>
      )}
      <button onClick={() => void row.actions.remove()} type="button">
        Delete
      </button>
    </li>
  );
};

interface SegmentRowProps {
  readonly itineraryId: string;
  readonly name: string;
  readonly segmentId: string;
}
```

The full version is the `studio-headless` example. Individual surfaces (`SegmentList`, `SegmentRow` and the rest) are also exported from the package root, under a `MountayaStudioProvider`, for a studio you arrange yourself.

## Traps to avoid

- Confusing the Map Publishing iframe with Embedded Studio. The first is read-only, on any page, as an iframe. The second edits, inside your product, as components.
- Forgetting the stylesheet. A missing import looks like a broken build: a misplaced canvas and unstyled controls.
- Leaving out `formatCutoffAt` and expecting cut-offs. Without it no cut-off is shown.
- Writing a French date with `Intl.DateTimeFormat` alone and expecting it to read as the map's. `Intl` writes "1 janv." where the elements write "1er janv.", and a date that may break across two lines: write it with `formatDate` of `@mountaya/elements/i18n`.
- Keeping an `optimizeDeps` entry or a `setWorkerUrl` call written for Vite 8's development server or a CDN. The worker beside the published files is found with neither.
- Importing `ItineraryProfile` from the package root when no map is on the page. The root brings MapLibre; `/elements` does not.
- Importing `@mountaya/elements` at its root for the maths alone. Name the subpath.
- Giving `MapView` a container with no height. Nothing appears.
- Building the client on `getToken` rather than `session`. A request made before the first mint goes out under the key alone, and reads the published itinerary in place of the draft.
- Expecting the share dialog to hand a link out by being opened. It reads the link set and offers Create link where none is, so a link exists only once a person creates one; the co-pilot opening the dialog (`studio.share.open`) creates nothing either.
- Setting `i18n.language` with no bundle imported. The studio shows English: import the language's subpath and pass it as `translations` and `studioTranslations`.
- Expecting overlays for a viewer with no organization. Overlays are an organization member's.
- Building a new `Mountaya` on every render. Build it once with `useState`.
- Shipping a studio key with only `studio-embedded`. The studio's search, routing, elevation profile and map all fail: add `data` and `tiles`.
- Minting the studio's token without `surface: "studio-embedded"`, a read-only viewer's included. The host refuses it with a `MountayaConfigurationError` before its first request.
- Expecting a `MountayaStudioViewer` on a token minted without `user_id` to show drafts. It reads what the publishable key alone reaches: mint its token for the member who looks to preview drafts.
- Minting `studio-embedded` tokens for your own clients' calls. They are recorded as the studio's and held to its bounds rather than your agreement's limits: your own clients take the default `api` surface.
- Writing a tile `transformRequest` by hand. The map derives one from the client.
- Promising Embedded Studio outside TypeScript. It is TypeScript-only: the Swift, Kotlin and Dart SDKs, each published at `0.2.0`, carry the client, the map and its elements but no editor (the `mountaya-sdk-swift`, `mountaya-sdk-kotlin` and `mountaya-sdk-dart` skills).
