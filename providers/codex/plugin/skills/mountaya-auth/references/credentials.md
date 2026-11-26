# Credentials, scopes and what each one reaches

Read this before choosing scopes for a key, before explaining why a request reads the published version instead of the draft, and before acting as a member through the Map Studio API. How a write is sent, retried and made conditional is in `requests.md`.

## Contents

1. [The four credentials](#the-four-credentials)
2. [Scopes](#scopes)
3. [Where a session token is required](#where-a-session-token-is-required)
4. [Read tiers: draft or published](#read-tiers-draft-or-published)
5. [Acting as a member](#acting-as-a-member)
6. [Serving anonymous viewers](#serving-anonymous-viewers)
7. [Share tokens](#share-tokens)
8. [Query-parameter forms](#query-parameter-forms)
9. [Traps to avoid](#traps-to-avoid)

## The four credentials

| Credential | Header | Query form | What it is for |
| --- | --- | --- | --- |
| Publishable key `pk_` | `X-API-Key` | `publishable_key`, on the Data API and the Tile API only | Identifies the organization. Safe in a browser or a mobile app. |
| Secret key `sk_` | `X-API-Key` on `POST /v1/sessions`; `X-Secret-Key` on the MCP Server | none | Mints session tokens. Server only. |
| Session token `sess_` | `X-Session-Token` | `session_token`, on the Data API and the Tile API only | Accompanies the publishable key it was minted for. At most 5 minutes, no refresh. |
| Share token `share_` | `X-Share-Token` | `share_token`, on every operation that takes a share link | Replaces the key. Read-only, one itinerary or one collection. |

A key is its prefix followed by 32 lowercase hex characters. The header form wins when both forms are sent, and a header that does not resolve is a `401` rather than a reason to read the query. A query value present without its prefix is a `401` too, never read as absent, while an empty one counts as absent. A request carrying both a key and a share token is read under the key.

## Scopes

A key stores exactly the list of scopes it was given, and a key in force carries at least one. A key carrying `management` carries no other scope: creating or updating one with `management` beside another scope answers `400`, one `VALIDATION_FAILED` entry per scope listed beside it at its position in `scopes`, asked before any product, so never the `402`, and nothing is created or changed. Keys that carried both were narrowed to `management` alone, so a page still sending one is refused its product operations with `403`. A revoked key lists what it carried when it was revoked, which can be none, so never assume `scopes[0]` exists on a listed key. Each scope names one product, and a scope can be granted only while the organization holds that product: granting one it does not hold answers `402` with one entry per refused scope.

| Scope | Opens | Notes |
| --- | --- | --- |
| `publishing` | The Map Publishing iframe and the read operations of the Map Studio API: layers, activities, itineraries, collections, zones, the organization itself, and an itinerary's route file | Read-only. Needs Map Publishing, which an agreement grants. Map Publishing is also asked beyond the scope, whichever credential sends the request: publishing an itinerary or a zone needs it beside Map Studio, downloading a draft as a file needs it, and published content, share links and the iframe included, is served only while the organization holds it. |
| `studio-embedded` | Everything `publishing` reaches, plus every operation that acts as a member: creating, editing, publishing and sharing itineraries, collections and zones, the AI agent, collaboration, and the person's own memberships, preferences and invitations under `/v1/me` | Needs Embedded Studio, granted by agreement, in an organization whose agreement also includes Map Studio. Every operation needs a session token minted for `studio-embedded` naming a user. A key carrying it carries `tiles` and `data` beside it: a create or update listing it without either is a `400`, one entry per missing scope at `scopes`, before any product is asked. |
| `data` | The Data API, called directly | Needs the Data API product. Does not open the MCP Server. |
| `mcp` | The Data API, reached through the MCP Server | Needs the Data API product. Does not open the Data API directly. |
| `tiles` | The Tile API: specifications and `{z}/{x}/{y}` tiles | Needs the Tile API product. |
| `management` | The organization's account: its keys, members, invitations, settings, AI provider configuration, usage, billing and webhook endpoints | Belongs to no product. Carried alone, on a key of its own that never ships to a client. |

Two consequences that are easy to get wrong:

- **The hosted iframe needs `publishing` and nothing else.** Tiles drawn by Mountaya's own embed are checked against the key's `publishing` scope. Its overlay and content tiles are recorded as `embedding` usage, shown apart and counted toward the organization's tile limit and allowance as its own clients' tiles are; the base map they are drawn on is recorded under `terrain` and never counted, on any surface. It is not an Embedded Studio, so it needs no studio session token. A map drawn from your own pages needs `tiles`, whatever else the key carries.
- **Embedded Studio on your own domain needs three scopes and its own session.** `studio-embedded` covers the Map Studio API. The studio you mount routes and searches through the Data API and draws its tiles through the Tile API, so every key carrying `studio-embedded` carries `data` and `tiles` too, and the organization needs both products held. A key listing `studio-embedded` without either is refused with a `400`; nothing is added for you. Every studio host, the editor and a read-only viewer alike, runs on a session token minted with `surface: "studio-embedded"`, and refuses any other, and a publishable key given no session token, before its first request; what it asks of the Data API and the Tile API under that token is recorded as `studio-embedded` usage and never counted while the organization holds Embedded Studio.

Every operation states the scope it needs: `x-pkey-scope` in the REST contract, `@pkeyScope` in the Data API schema, and the doc comment of the matching method in `@mountaya/client`.

## Where a session token is required

| Surface | Required |
| --- | --- |
| Map Publishing, and the Map Studio API and Tile API requests not named below | Only when the organization turns on the `require_session_token` safety rule. A new organization starts with it off. |
| `management` operations of the Map Studio API | On every request. A write needs a token naming a user; a read accepts one minted without `user_id`, and one that names a user is held to that user, as below. |
| `studio-embedded` operations of the Map Studio API | On every request, minted with `surface: "studio-embedded"` and `user_id`: the token names the user the request acts as. A token minted for any other surface is a `401`. |
| Every operation under `/v1/me` | On every request, minted with `user_id`. |
| Data API | On every request, whatever the organization's settings. |
| MCP Server | Never sent by the client. The server mints one from the key pair, or from the OAuth binding. |

`require_session_token` is not limited to the iframe: with it on, every publishable-key request on the Map Studio API and the Tile API is refused without a token. The full list of safety rules lives in the `mountaya-tile-api` skill, `references/safety-rules.md`.

## Read tiers: draft or published

An itinerary or a zone is edited as a draft and shown to the public as a published snapshot. The credential decides which one a request is served.

| The request carries | Own organization's resources | Another organization's public resources |
| --- | --- | --- |
| A share token | The itinerary or collection the token names, and a collection's itineraries and zones, as published | Not applicable |
| A publishable key alone | By id: public or private, as published. In listings: public only, with `viewer` as every `role` | By id, as published |
| A publishable key and a session token minted without `user_id`, whatever its surface: a public viewer's, the iframe's, a backend's `api` one | As a publishable key alone, on every API | By id, as published |
| A publishable key and a session token naming a member | Public and private, as the current draft | By id, as published |

So a map, a page or a backend that must show unpublished work sends a session token naming a member with the key, and one that shows what the public sees sends the key alone or a token minted without `user_id`. The one token minted without `user_id` that reads drafts is the one Mountaya's MCP Server mints for itself. A private resource never appears in a listing made with a key alone: reaching one means already holding its id. An itinerary or a zone never published, or taken down, is a `404` by id and absent from every listing, collection, search result and tile under a key alone or a token minted without `user_id`. A zone's privacy is a choice of its own, independent of its publication, and a new zone is private. Every listing pages by cursor, and the tier applies on every page as on the first: `requests.md` says how to page.

## Surfaces a session token is minted for

`surface` on `POST /v1/sessions` names what a token is for, signed into it for its whole life. It decides where the token is accepted and, on the Data API and the Tile API, whether its requests count.

| `surface` | Mint it for | Its Data API and Tile API requests |
| --- | --- | --- |
| `api`, the default | Your own clients: a backend, a page, an SDK call | Counted toward the limits, the allowances and the invoice |
| `studio-embedded` | Every Embedded Studio, the editor (naming a member) and its read-only viewer (minted without `user_id`). Only a key carrying the `studio-embedded` scope gets one, any other key being a `403`, and only while the organization holds Embedded Studio, which is otherwise a `402` | Recorded apart and never counted while the organization holds Embedded Studio, and counted as `api` once it does not. Held to 300 Data API requests and 6,000 tiles a minute per member, or per client IP address for a token minted without `user_id`, then 3,000 and 60,000 per organization. A token minted without `user_id` reads as a publishable key alone does |
| `mcp` | Nothing: the MCP Server mints its own, and asking for it is a `403` | Counted, as `api` is |

A `studio-embedded` token is the only one a `studio-embedded` operation accepts, and elsewhere it is accepted like any token, the `data` scope and the Data API product still required on the Data API. A backend that mints `studio-embedded` tokens for its own calls is seen doing so in the usage: the agreement governs it.

## Acting as a member

A publishable key names an organization, and the session token names the user a request acts as. No header names a user: `X-User-Id` is gone, and nothing a page sends can name somebody else. Your backend names the user when it mints the token, with `user_id` on `POST /v1/sessions`: a member of the key's organization in any role, or a user whose verified email address has an invitation to it waiting. The token names that user for its whole life.

Every Map Studio API operation declares `x-acting-user`, which says what it asks of that user:

| `x-acting-user` | Operations | A token minted without `user_id` | A token naming a user |
| --- | --- | --- | --- |
| `required` | Every `studio-embedded` operation, every `management` write, every operation under `/v1/me` | `401` | Acts as that user, answered only while the user holds the role the operation asks |
| `optional` | Every `management` read | Answered, and asked no role, under an `api` token, which stays on your own backend; `401` under a `studio-embedded` one | Answered only while the user holds the role the read asks, otherwise `403` |
| `none` | Every other operation | Answered, reading content as the key alone does | Answered alike, whoever the token names, drafts included |

| Failure, in the order checked | Answer |
| --- | --- |
| No session token, or one minted without `user_id`, on a `required` operation, or one minted for any surface but `studio-embedded` on a `studio-embedded` operation, or one minted for `studio-embedded` without `user_id` on a `management` read | `401`, once the key, its organization and the calling page have passed |
| The token's user is not a member, or is a member without the role the operation asks (a write to an itinerary, a collection or a zone needs **owner**, **admin** or **contributor**) | `403`, the same body for each, once the product (`402`) and the scope (`403`) have passed |

Where these sit among the other refusals is in `errors-and-limits.md`, under "Which refusal you get first".

`POST /v1/sessions` answers `403` to a `user_id` that matches no member or invitee, whether or not the user exists, and mints nothing. A token minted without `user_id` writes nothing, and whatever its surface reads content only as the publishable key alone does: a backend that reads drafts mints its token for a member. Minted for the default `api` surface under a key carrying `management`, it still reaches every `management` read, asking no role of anyone, so such a token stays on your backend. A token handed to a public viewer is minted for `studio-embedded`, which every `management` read refuses (below). A user whose invitation is still pending holds no role: such a token reaches the four operations marked `x-pending-invitee: true`, the invitation operations under `/v1/me` (`getMyInvitations`, `postMyInvitationAccept`, `deleteMyInvitation`) and `getMyOrganizations`, which answers an empty list, and nothing else until the invitation is accepted. `getMyPreferences` and `patchMyPreferences` answer `404` when the account the token names no longer exists.

| `management` operation | Role the token's user needs |
| --- | --- |
| Reading the members, the invitations, the settings and the AI provider configuration | Any role |
| Reading the publishable keys, both usage reads, the billing and every webhook read, the event type catalog included; every change to the account but the ones below | **owner** or **admin** |
| Leaving the organization (`deleteOrganizationMember` naming yourself) | **contributor** or **viewer** |
| Granting `admin`, changing or taking away an admin's role (one's own included), removing an admin, inviting with the role `admin`, and an admin or the owner leaving | Nobody under a key: `403` |
| The AI provider and billing product catalogs | None |

Under a key, a session token governs the members with at most an admin's say, whoever it names, the owner included. The owner makes the acts the table gives to nobody signed in to Mountaya's web application, and hands ownership on there too: no operation of the public API transfers ownership.

A user who holds no role there, having left the organization or with an invitation still pending, gets `403`, never `404`. Outside `management`, `patchMyPreferences` takes any role too, a viewer's included, and answering an invitation under `/v1/me` asks for none. The Data API is query-only and takes no acting user.

## Serving anonymous viewers

A page that shows the organization's maps to visitors who sign in to nothing, such as a read-only `MountayaStudioViewer`, runs on a token minted for `studio-embedded` without `user_id`, which the integrator's backend mints and hands to the browser. Anyone can call that endpoint, a script as easily as a browser, so what keeps it safe is what the token is worth, not who may ask for it. Such a token writes nothing and, as every token minted without `user_id` does, reads as the public does, exactly what the publishable key alone reaches: what the organization publishes, never a draft, and public-only listings. What it adds over the bare key is that the Embedded Studio's bounds hold its Data API requests and its tiles, per client IP address and per organization, and neither is counted. Its Map Studio API reads are held as a bare key's are: 600 a minute per client IP address, then the organization's 6,000, apart from the reads members make. A viewer that must preview drafts takes a token minted for the member who looks.

- **A least-privilege key for the viewer.** A publishable key of its own: `studio-embedded`, with the `tiles` and `data` every key carrying it holds, and nothing more. It cannot carry `management`, which a key carries alone.
- **An `Origin` check.** The endpoint answers only the origins of the integrator's own pages, which keeps other sites' browsers off it. A script sends any `Origin` it likes, which is why the key comes first.
- **A per-address limit** on the endpoint, so a script calling it in a loop meets that limit rather than the secret key's minting ceiling.
- **One token, reused.** Hand every visitor the token already held until shortly before its `expires_at`. Mountaya may answer a mint with the token it returned moments earlier for the same key and surface anyway, and a token returned again costs nothing against the minting ceiling.

## Share tokens

A share token is `share_` followed by 32 hex characters. It carries no key, no session and no user.

| Minted for | The token reaches |
| --- | --- |
| An itinerary | That itinerary alone |
| A collection | That collection and the itineraries and zones inside it, each as published, including anything filed into it later |

- Read-only: `GET`, `HEAD` and `OPTIONS`.
- Privacy-independent: the link, not the privacy flag, is the gate.
- Opaque on failure: a malformed, unknown, disabled or rotated token answers `401`. Do not branch on which.
- No expiry and no per-recipient scoping. A link is a sub-resource of what it shares, `.../share-link`: `POST` mints it (`201` the first time, `200` with the same link after), `GET` reads it or `null`, rotating (`POST .../share-link/rotate`, labelled **Reset link** in the studio) issues a new token and ends the old one, and `DELETE` ends the link (`200` when there is none).
- Reading, minting, rotating and disabling act as a member with a write role: a key with `studio-embedded` and a session token minted for `studio-embedded` naming that member, or that member signed in to Mountaya's web application. Neither a share token nor a bare publishable key reaches them.
- The two kinds look identical on the wire, so a token does not say which one you hold.
- Besides its resource, a share token reaches the catalogs a map reads (the Map Studio API's `/v1/layers` and `/v1/activities`, and the Tile API's `/v1/tile-layers`) and the overlays its organization's allowlist admits, held to the overlay time control as the organization's embed is.
- Accepted only from a page on Mountaya's own domain, or from a request that names no page (no `Origin`, no `Referer`).
- Recorded, never counted: a tile drawn through a share link is recorded as `share` usage of the organization that owns the link and counts toward none of its limits or allowances. It is held to 600 tiles a minute per client IP address on the Tile API, then 60,000 a minute across every link of the organization that owns it (the `share` policy), and its Map Studio API reads to 600 a minute per client IP address, then 6,000 per organization that owns the link. A share link exists only under an agreement, so it never asks for a card. See `errors-and-limits.md`.
- Rotating or disabling a link governs the next request Mountaya answers, while a public tile a shared cache already holds may be served for up to 5 minutes more (`requests.md`, "When a change takes effect").

## Query-parameter forms

A map library's tile request and an `<img>` tag cannot set a header, so the Data API and the Tile API read `publishable_key` and `session_token` from the query on every request, and every operation that takes a share link reads `share_token` there. The secret key has no query form, and neither has `auth_token`, the name of no credential any surface reads.

The Map Studio API reads no key and no session token from the query, `getItineraryExport` included: every client of it sets headers. Sent there in the query alone they are not read, and the request is the `401` of one carrying no credential; sent beside credentials in the headers, they are query parameters the operation does not declare, a `400`. To hand a person a download link, use the Data API's `exportItinerary`, which answers a signed URL that needs no credential and works for ten minutes (the `mountaya-data-api` skill).

The Map Publishing iframe is a page, not an API: `publishable_key` and `session_token` on its `src` are its own parameters (the `mountaya-map-publishing` skill).

Tile URLs returned by a Tile API specification carry no credential. A map library fetches them itself, so append `?publishable_key=` (and `&session_token=` when needed) to each template, or let `@mountaya/elements` attach the credential for you.

## Traps to avoid

- Enabling `data` and expecting the MCP Server to work, or the reverse. They are separate scopes on the same product.
- Enabling `publishing` and expecting your own MapLibre map to load tiles. That needs `tiles`.
- Sending a session token minted for one publishable key beside another. It answers `401`.
- Passing a share token beside a publishable key and expecting the share link's reach. The key wins.
- Building a Map Studio API URL with `?publishable_key=` or `?session_token=`, a download link to `getItineraryExport` included. Alone they answer `401`, beside headers `400`: send the headers, or hand out the signed URL `exportItinerary` answers.
- Expecting a key alone to return a draft or a private listing. It reads published content, and listings are public-only.
- Asking for `management` beside a product scope on one key. It is a `400`: the account's key carries `management` alone.
- Minting a session token for whatever `user_id` a page sends. The token is what authorizes the member, so mint it for the person signed in to your product.
- Sending `X-User-Id`, or code written for it. No header names a user: the token minted with `user_id` does.
- Writing with a token minted without `user_id`. Every write but `POST /v1/sessions` and the organization lookup asks for a user, and answers `401` without one.
- Expecting a token minted for a viewer to read the organization's keys, usage or billing. A `management` read under a token naming a user asks that user's role, and answers `403` without it; under a `studio-embedded` token minted without `user_id` it is a `401`.
- Expecting a token minted without `user_id` to show drafts, a public viewer's or a backend's alike. A token minted without `user_id` reads as the publishable key alone does; a backend or a viewer that reads drafts takes a token minted for a member.
- Assuming a share link stops working when a member leaves the organization. It works until it is rotated or disabled.
- Making an owner's act under a key: granting or taking away `admin`, removing or inviting an admin, an admin or the owner leaving. Each is a `403` under any session token; the owner makes them in Mountaya's web application.
- Treating the allowed domains as an access control on the key. They decide which pages may use the key from a browser that names them; a request naming no page is not checked.
- Scopes, products and what an agreement includes change. Verify against https://docs.mountaya.com/en/authentication/ before quoting them to a user.
