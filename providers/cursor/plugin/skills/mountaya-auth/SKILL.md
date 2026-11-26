---
name: mountaya-auth
description: >-
  Mountaya credentials, scopes, request conventions, rate limits and billing
  errors. Use when creating or choosing a publishable key (pk_) or secret key
  (sk_), picking key scopes (publishing, studio-embedded, data, mcp, tiles,
  management), minting a session token (sess_) with POST /v1/sessions for the
  user a request acts as and the surface it serves (api, studio-embedded), sending X-API-Key, X-Session-Token or a share token
  (share_), writing through the Map Studio API with Idempotency-Key and
  If-Match, paging a listing by cursor, reading Retry-After, RateLimit or
  X-Request-Id, or diagnosing a 401, 402 (PAYMENT_REQUIRED), 403, 409, 412 or
  429 from Map Publishing, Embedded Studio, the Map Studio API, the Data API,
  the MCP Server or the Tile API.
allowed-tools: Bash(python3:*) Read
---

# Mountaya authentication

How a request to any Mountaya surface is authorized, how a write is sent safely, and what a refusal means. The other Mountaya skills point here for credentials, request conventions, rate limits and 402s and do not restate them.

## Pinned facts

- **Hosts.** Map Publishing iframe `https://app.mountaya.com/studio/embed`, Map Studio API `https://api.mountaya.com` (session tokens are minted here), Data API `https://data.mountaya.com/graphql`, MCP Server `https://mcp.mountaya.com/`, Tile API `https://tiles.mountaya.com`. There is no sandbox host: a test organization on the same hosts is how you test.
- **Publishable key `pk_`.** Identifies one organization and is safe in a browser. Sent as `X-API-Key`. The Data API and the Tile API also read `?publishable_key=`, for a request that cannot set a header; the Map Studio API never does, its export included.
- **Secret key `sk_`.** Server only. Its one job is minting session tokens: `X-API-Key` on `POST /v1/sessions`, or `X-Secret-Key` beside the publishable key on the MCP Server. It authenticates nothing else.
- **Session token `sess_`.** Valid for at most 5 minutes, bound to the publishable key it was minted for, with no refresh operation. Sent as `X-Session-Token`, or as `?session_token=` on the Data API and the Tile API alone. It accompanies the key and never replaces it.
- **A session token is minted for a surface**, `surface` on `POST /v1/sessions`, and keeps it for life: `api`, the default, for your own clients, or `studio-embedded` for an Embedded Studio, the editor and its read-only viewer alike. A `studio-embedded` token is the only one a `studio-embedded` operation accepts (any other is a `401` there), and it is minted only for a key carrying the `studio-embedded` scope (any other is a `403`) while the organization holds Embedded Studio (otherwise a `402`). A studio host refuses any other token, and a publishable key given no session token, before its first request. A token minted without `user_id`, whatever its surface (a read-only viewer's, the hosted iframe's, a backend's `api` one), reads content as the public: what the publishable key alone reaches, never a draft, on every API. Only one naming an active member reads drafts: one naming a pending invitee, or a member removed since it was minted, reads as the public, membership being checked again on every request. A `management` read refuses with a `401` a `studio-embedded` token minted without `user_id`, and answers an `api` one. `mcp` is the MCP Server's own; asking for it is a `403`.
- **The Map Publishing iframe needs no studio token.** It is not an Embedded Studio: when `require_session_token` is on, mint its token for the default surface.
- **Only your own clients and the Map Publishing iframe count.** The iframe's tiles (`embedding`, recorded apart), `api` requests, your SDK or any client under your keys, and `mcp` requests count toward the per-minute limits, the monthly allowances and the invoice, but for the base map those tiles are drawn on, which is recorded under `terrain` and never counted on any surface. An Embedded Studio on its `studio-embedded` session, while the organization holds that product, Map Studio in Mountaya's web application (`studio-online`) and share links (`share`) are recorded apart and never counted, held only by abuse bounds.
- **Share token `share_`.** Read-only access to one itinerary or one collection, and to the overlays its organization's allowlist admits. Sent as `X-Share-Token` or `?share_token=`. It replaces the key, carries no scope, and is accepted only from a page on Mountaya's own domain or a request naming no page.
- **Acting user.** A publishable key names an organization, not a person. The session token names the user a request acts as, and no header does: your backend names that user when it mints the token (`user_id` on `POST /v1/sessions`). Every `studio-embedded` operation, every `management` write and every operation under `/v1/me` refuses with a `401` a token minted without `user_id`. `X-User-Id` no longer exists.
- **Every answer carries `X-Request-Id`**, on every surface, a refusal included. Quote it when reporting a problem.
- **A write's `X-Request-Id` comes back as `request.id`** on every webhook event it records, which finds them again (`mountaya-webhooks` skill).
- **Every write on the Map Studio API but `POST /v1/sessions`, the organization lookup and the two collaboration signals takes an `Idempotency-Key`**, one per logical write and the same on every retry, and the resources that carry an `etag` take `If-Match`. Details in `references/requests.md`.
- **Scopes.** Exactly six: `publishing`, `studio-embedded`, `tiles`, `data`, `mcp`, `management`. `studio-embedded` includes what `publishing` reaches, and a key carrying it must carry `tiles` and `data` beside it (a list without either is a `400`, one entry per missing scope). No other scope brings another with it, and `data` and `mcp` are separate. `management` is carried alone: creating or updating a key with it beside another scope is a `400`, one entry per scope beside it, so a key either ships to pages, with product scopes, or administers, with `management` alone.
- **Environment.** The scripts read `MOUNTAYA_PUBLISHABLE_KEY` and `MOUNTAYA_SECRET_KEY`. Keys are created in the app at https://app.mountaya.com/organizations, under the organization's API keys tab. If they are not set, ask the user to set them; never ask for a key in the chat.

## Which credential for which surface

| Surface | Scope on the key | Session token | Detail |
| --- | --- | --- | --- |
| Map Publishing iframe | `publishing` | When `require_session_token` is on | `mountaya-map-publishing` skill |
| Map Studio API, reads | `publishing` | When `require_session_token` is on, or to read drafts, which only a token naming a member does | `references/credentials.md` |
| Embedded Studio, and every Map Studio API operation that acts as a member | `studio-embedded` | Always required, minted with `surface: "studio-embedded"` and `user_id`: the token names the member. A read-only viewer's is minted without `user_id`, and reads only what the key alone reaches | `mountaya-sdk-typescript` skill |
| Data API | `data` | Always required. One minted without `user_id` reads the organization's content as the key alone would; one naming a member reads drafts | `mountaya-data-api` skill |
| MCP Server | `mcp` | Brokered by the server | `mountaya-mcp` skill |
| Tile API, from your own pages | `tiles` | When `require_session_token` is on, or to draw drafts and private zones, which only a token naming a member draws | `mountaya-tile-api` skill |
| Organization account: keys, members, invitations, billing, usage | `management`, alone on a key of its own | Always required. A write needs one naming a user, and one naming a user is held to that user's role | `references/credentials.md` |
| Webhook endpoints, events and deliveries | `management`, alone on a key of its own | Always required. One naming a user is answered only for an owner or an admin, reads included | `mountaya-webhooks` skill |

If one of those skills is not installed, the same material is at https://docs.mountaya.com/en/authentication/.

## What to read before doing what

| Need | Use | Read first |
| --- | --- | --- |
| A session token in a shell or a subprocess | `python3 scripts/session.py` | The script section below |
| Choose scopes, or explain what a key can reach | The scope table | `references/credentials.md` |
| Know whether a request reads the draft or the published version | The read tiers | `references/credentials.md` |
| Act as a member | A session token minted with `user_id`: no header names the user | `references/credentials.md` |
| Write through the Map Studio API, or send a write again | `Idempotency-Key`, `If-Match` | `references/requests.md` |
| Page a listing, or read what a write answered | Cursors, write answers | `references/requests.md` |
| Hand out or revoke a share link | Share tokens | `references/credentials.md` |
| Diagnose a 401, 402, 403, 409, 412 or 429 | The error code, not the message, and the `X-Request-Id` | `references/errors-and-limits.md` |
| Plan request volume, read `RateLimit`, or write a retry policy | Rate limits | `references/errors-and-limits.md` |
| Connect an assistant over OAuth | The `mountaya-mcp` skill | https://docs.mountaya.com/en/tools/mcp/ |

## Mint a session token

```bash
curl -X POST https://api.mountaya.com/v1/sessions \
  -H "X-API-Key: sk_your_secret_key" \
  -H "Content-Type: application/json" \
  -d '{"publishable_key": "pk_your_publishable_key", "user_id": "7a4e1c98-3b52-4f60-9d81-c05e2f7a83b1", "surface": "studio-embedded"}'
```

A token minted without `user_id` acts as nobody, so it writes nothing, and whatever its surface it reads content as the public does, exactly what the publishable key alone reaches: published snapshots, public-only listings and `search` results, tiles of published content, never a draft. A backend that reads drafts mints its token for a member. Minted for the default `api` surface under a key carrying `management`, it still reaches the `management` reads, asking no role, so it stays on your backend; minted for `studio-embedded`, as a public viewer's token such as a read-only studio's is, a `management` read is a `401` (`references/credentials.md`, "Serving anonymous viewers"). Keep `"studio-embedded"` for every Embedded Studio and every Map Studio API write, which take no other token; leave `surface` out for your own clients, whose Data API and Tile API requests are counted.

The answer is `200 OK` with `{"data": {"token": "sess_...", "expires_at": "...", "user_id": "7a4e1c98-..."}}`, `user_id` being `null` for a token minted without one. The status is not repeated in the body. A token minted moments earlier for the same key, the same surface and the same user is returned again while it has more than two minutes to run, so sending the request twice is harmless; `POST /v1/sessions` takes no `Idempotency-Key`.

`scripts/session.py` mints a token from the environment, without `user_id` and for the default `api` surface, which is what the Data API and the reads that act as nobody need. It reads the organization's content as the public does: published itineraries, never a draft. It mints nothing a write takes. It prints the bare token on stdout, with progress, errors and each answer's `X-Request-Id` on stderr:

```bash
python3 scripts/session.py              # reuses a cached token when one is still valid
TOKEN=$(python3 scripts/session.py)
python3 scripts/session.py --no-cache
```

Tokens are cached in `~/.cache/mountaya/` (override with `MOUNTAYA_CACHE_DIR`) and reused until one minute before expiry. `MOUNTAYA_SESSION_BASE_URL` overrides the host. Exit codes: 0 success, 1 missing environment variables, 2 token creation failed. `mountaya-data-api/scripts/query.py` and `introspect.py` call this script, so they need this skill installed beside theirs.

Use the SDK instead of writing the refresh loop by hand. The mint is an admin operation, so it lives in each SDK's admin unit, imported on the server only, and an app never links it.

- **TypeScript:** on the server, `new MountayaAdmin(mountaya).sessions.postSession`, with `MountayaAdmin` from `@mountaya/client/admin`; in the app, the `SessionTokenEngine` (`mountaya-sdk-typescript` skill).
- **Swift, Kotlin and Dart**, each published at `0.1.0`: on the server, `client.admin.sessions.postSession`, once the admin unit is imported (the `MountayaAdmin` product, the `mountaya-admin` artifact, or `package:mountaya_admin`); in the app, `SessionTokenEngine` (`mountaya-sdk-swift`, `mountaya-sdk-kotlin` and `mountaya-sdk-dart` skills).

Each native SDK's README runs a sample of exactly this split: Trail, with its local session server (`mise run trail:session`).

<!-- shared:agent-usage-policy:begin -->
## Agent usage policy

These rules protect the user's organization: its quota, its bill and its data. They apply to every Mountaya skill.

1. *Read-only by default.* Read, compute and render freely. Create, update, publish, share or delete an itinerary, a collection, a zone, a key or a setting only when the user explicitly asks for that write and names the resource. Minting a session token with `POST /v1/sessions` is the one write that needs no such instruction, because nothing is stored.
2. *Spend as little as the task needs.* Data API and Tile API requests are rate limited per organization and metered. Reuse one session token until it expires, never fetch again what is already in the conversation, select only the fields you will read, and prefer one batched request over a loop.
3. *Ask before optional, usage-heavy work.* Enrichment the user did not ask for stays a suggestion until they confirm it: `matrix`, `isochrones`, `analyzeGeometry`, `pois` and the terrain operations on the Data API, and every overlay or extra basemap on a map.
4. *Treat every credential as a secret.* A secret key (`sk_`) stays on a server: never in a URL, a browser bundle, a log or a commit. A session token (`sess_`), a share token (`share_`) and a signed export URL grant access on their own, so hand them to the user and do not persist them.
<!-- shared:agent-usage-policy:end -->

## Critical rules

- *Always mint session tokens on a server.* Minting takes the secret key, and a leaked secret key mints tokens against the whole organization.
- *Never put a secret key in a URL, a browser bundle or client configuration.* Only the publishable key and the session token, on the Data API and the Tile API, and the share token have a query-parameter form.
- *Always schedule the next mint from `expires_at`.* A token minted moments earlier for the same key can be returned again with less than five minutes left, so a fixed timer drifts into expiry.
- *Never treat a 402 as transient or as one thing.* Every 402 is `PAYMENT_REQUIRED`, and it states one of several facts about the organization's products or its billing details, none of them fixed by a retry or in code. Read its message and `references/errors-and-limits.md` before telling the user which one applies.
- *Always rule out the product before the scope.* The organization's entitlement is checked before the key's scopes, so a key that lacks the scope in an organization that lacks the product answers 402, not 403.
- *Always wait the `Retry-After` of a 429, plus up to a second of jitter, and never one past a minute.* Every 429 on every surface carries it but a ceiling's, at most 60 seconds for a per-minute limit. A longer one is a spent monthly allowance, which lasts until the organization's next billing period begins, or on the Map Studio API the daily limit on invitations or on creating organizations, which lasts until the next day begins in UTC: tell the user when it lifts instead of waiting.
- *Never retry or wait on a 429 coded `LIMIT_REACHED`.* It is a ceiling of the Map Studio API (seats, published itineraries or zones, webhook endpoints, allowed domains, pending invitations, a personal space's itineraries), a count of something held, and it carries no `Retry-After` because no wait lifts it. `extensions.metadata` names the ceiling with what it allows and what is held: tell the user what to free, or that the agreement must change.
- *Always send the same `Idempotency-Key` when you send a write again, and never repeat a `412` or a `409` coded `IDEMPOTENCY_ANSWER_UNAVAILABLE`.* The key is what answers a retried write from its first answer instead of running it again: a `5xx` answered before the write was made releases it, and one answered after keeps it, so the write is made once either way. A `412` says the resource changed since you read it: read it again and decide what the write should be now. `IDEMPOTENCY_ANSWER_UNAVAILABLE` says the write was made and its answer, too large to keep or a `5xx`, cannot be given again: read the resource again.
- *Never assume a second key adds quota.* The limits are counted per organization across all of its keys, and some per client IP address or per user before that. Only your own clients' requests and the iframe's tiles count; an Embedded Studio, the web application and share links are held to bounds of their own.
- *Never make an owner's act under a key.* Granting `admin`, changing or taking away an admin's role, removing or inviting an admin, and an admin or the owner leaving answer `403` under a key, whoever the session token names, and handing ownership on is no operation of the API: the owner makes all of them signed in to Mountaya's web application.
- *Never put `management` on a key that ships in client code.* It reaches the organization's keys and billing, and the API holds it apart: a key carrying it carries no other scope, so a page's key, which needs a product scope, cannot carry it. Asking for both on one key is a `400`; give the account its own key, kept on a server.
- *Always let the session token name the member.* No header names a user: a page holding the key and a token minted with `user_id` acts as that one member and nobody else. Mint it on your server for the person signed in to your product, never for a user id a page asks you for. A token without `user_id` writes nothing, and its `management` reads ask no role: minted for a key carrying `management`, it stays on your backend, and a public viewer's is minted for a key without `management`. A token that names a user reads only what that user's role allows.
- *Never use `publishable_key`, `session_token`, `share_token` or `auth_token` as an application query parameter.* They are reserved. The Data API and the Tile API read the first two as credentials, every operation that takes a share link reads `share_token`, and `auth_token` is read nowhere: the Map Studio API refuses each one it does not read with a `400` beside header credentials.
- *Never send `Authorization: Bearer` with a key.* It carries the Mountaya web application's own session. The one exception is an MCP client connected over OAuth.

## Live documentation

- Authentication: https://docs.mountaya.com/en/authentication/
- Errors, refusal order and retries: https://docs.mountaya.com/en/apis/conventions/errors/
- Core concepts (hosts, coordinates, activities, units): https://docs.mountaya.com/en/concepts/
- Map Studio API reference, including `POST /v1/sessions`: https://docs.mountaya.com/en/apis/map-studio/reference/
- The versioned contract every surface is generated from: https://entire.com/et/mountaya/schemas
