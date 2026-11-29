# Errors, 402s, ceilings and rate limits

Read this before telling a user why a request was refused, and before writing a retry policy. It is the single home of the 402, ceiling, rate-limit and retry explanation for every Mountaya skill.

## Contents

1. [The error envelope](#the-error-envelope)
2. [Which codes each surface sends](#which-codes-each-surface-sends)
3. [What a 402 says](#what-a-402-says)
4. [Ceilings](#ceilings)
5. [Which refusal you get first](#which-refusal-you-get-first)
6. [Rate limits](#rate-limits)
7. [Rate-limit headers](#rate-limit-headers)
8. [What counts as Data API usage](#what-counts-as-data-api-usage)
9. [Retry policy](#retry-policy)
10. [Traps to avoid](#traps-to-avoid)

## The error envelope

Every surface answers a failure with an `errors` array. Branch on `extensions.code`, which is a closed vocabulary. Never branch on `message`: it is written for a person and localized by `Accept-Language`.

```json
{
  "errors": [
    {
      "message": "Name is required",
      "path": ["request", "body", "name"],
      "extensions": { "code": "VALIDATION_FAILED" }
    }
  ]
}
```

One entry is emitted per rejected field. A `400` for a request that does not match the operation's declared parameters or body is bounded in size: past the bound it lists the first entries, in order, and one last entry with no `path` says how many problems it leaves out. Never parse that entry's wording, and never rely on the bound's figures. Every answer, a refusal included, carries `X-Request-Id`, 32 lowercase hexadecimal characters: quote it when reporting a problem, since it is what finds the one request among the rest. The field path sits in a different place per surface:

| Surface | Where the field path is | Prefix |
| --- | --- | --- |
| Data API | `errors[].extensions.path` | `["input", ...]` |
| Map Studio API, Tile API | `errors[].path` | `["request", "body" \| "params" \| "query" \| "headers", ...]` |

On the Data API, `errors[].path` is the GraphQL response path (which field of the query failed), not the input path. A 5xx is opaque everywhere: one entry, a generic message, no field path.

A 409 that can name what it collided with reports it at the response-level `extensions.metadata` on the Map Studio API, and so does a refusal coded `LIMIT_REACHED`, as `{limit, allowed, used}`. See https://docs.mountaya.com/en/apis/conventions/errors/ for the shapes.

Every `401` carries the same message and a `WWW-Authenticate` header naming the credential to send, whatever the credential lacked: the order below is what tells the causes apart.

## Which codes each surface sends

| Code | Status | Map Studio API | Data API | Tile API |
| --- | --- | --- | --- | --- |
| `BAD_REQUEST` | 400 | yes | yes | yes |
| `VALIDATION_FAILED` | per entry of a 400 (under `200` on the Data API) | yes | yes | yes |
| `UNAUTHORIZED` | 401 | yes | yes | yes |
| `PAYMENT_REQUIRED` | 402 | yes | yes | yes |
| `FORBIDDEN` | 403 | yes | yes | yes |
| `NOT_FOUND` | 404 | yes | yes | yes |
| `METHOD_NOT_ALLOWED` | 405 | yes | yes | yes |
| `CONFLICT` | 409 | yes | never sent | no |
| `AI_PROVIDER_NOT_CONFIGURED` | per entry of a 409 | yes | no | no |
| `IDEMPOTENCY_KEY_IN_USE` | per entry of a 409 | yes | no | no |
| `IDEMPOTENCY_ANSWER_UNAVAILABLE` | per entry of a 409 | yes | no | no |
| `REDELIVERY_IN_PROGRESS` | per entry of a 409 | yes | no | no |
| `SECRET_ROTATION_IN_OVERLAP` | per entry of a 409 | yes | no | no |
| `PRECONDITION_FAILED` | 412 | yes | no | no |
| `LIMIT_REACHED` | per entry of a 429 | yes | no | no |
| `PAYLOAD_TOO_LARGE` | 413 | yes | yes | no |
| `TOO_MANY_REQUESTS` | 429 | yes | yes | yes |
| `INTERNAL_ERROR` | 500 | yes | yes | yes |
| `NOT_IMPLEMENTED` | 501 | declared, not answered | yes | no |
| `BAD_GATEWAY` | 502 | declared, not answered | never sent | no |
| `SERVICE_UNAVAILABLE` | 503 | yes | never sent | no |
| `GATEWAY_TIMEOUT` | 504 | yes | yes | yes |

On the Data API, `extensions.code` is always a member of the schema's `ErrorCode` enum, apart from the few codes the GraphQL protocol answers before any field runs, which the `mountaya-data-api` skill lists.

This table is a snapshot of contract `v0.10.0`, taken 2026-11. Each surface's own enum is authoritative: the `ErrorCode` enum in the Data API schema, and `errors[].extensions.code` in `openapi/api.yaml` and `openapi/tiles.yaml` at https://github.com/mountaya/schemas. Switch on each surface's own set, not on the union.

`NOT_FOUND` is what a resource you may not view answers, the same as one that does not exist. Never tell a user "you lack access" on a 404: the two cases are indistinguishable by design.

## What a 402 says

A 402 states a fact about the organization's agreement or its billing details. It is never fixed by retrying, never by switching to another key of the same organization, and never in code.

A 402 is one kind of answer whatever its entries carry, and in `@mountaya/client` it is always a `MountayaBillingError`. Its entry carries `PAYMENT_REQUIRED`, and only the message tells the facts apart. A ceiling is never a 402: it is a `429` coded `LIMIT_REACHED` (see [Ceilings](#ceilings)).

| Fact | Where | What fixes it |
| --- | --- | --- |
| The organization does not hold the product the call needs. A publish (`postItineraryPublication`, `postZonePublication`) and a draft's download need Map Publishing, and every Map Studio API write that creates or changes something needs Map Studio as well (taking something down does not). The Data API and the MCP Server are held while the metered subscription its first card opens is in force; every other product is granted by its agreement. | Every surface | For the Data API and the MCP Server, an owner or admin adds a card in the organization's billing settings. For any other product, changing the agreement: Talk to us (https://mountaya.com/en/contact/). |
| The organization is billed by card and holds the Data API, but has no payment method on file. | Data API and MCP Server only | An owner or admin of the organization adds a payment method in its billing settings. The same call then succeeds. |
| The organization still owes invoices, open or uncollectible, those of an ended subscription included, and they could not be charged to the card being saved or to the default payment method; or the card being saved failed to pay an invoice another organization still owes. Nothing opens, and a card being saved is kept without becoming the default. | `postOrganizationBillingPaymentMethod` and `postOrganizationBillingSubscription`, which open the Data API | Paying what is owed: saving a card that can be charged for it, or running the subscription again once the default payment method can be; or saving another card, one that has not failed to pay another organization's invoice. |

A self-serve subscription is billed from the moment it opens, the requests of the day it opens included, and is invoiced per billing period, the calendar month in UTC, from the 1st to its last day, the first one ending with the month it opens in: each month's invoice is issued at the start of the next, every day of the month, its last included, reaches it, and a subscription that ends is invoiced at its period's end, its last day included. A failed renewal keeps the Data API for at most about seven days of retries, then the subscription ends; a subscription that has never paid an invoice loses the Data API on its first failed payment, and gets it back if a retry pays within those days. Once the subscription has ended, the Data API answers `402` until the organization opens it again, which first charges what it owes. `getOrganizationBillingInfo` answers `data: null` before the organization has a billing account, and `patchOrganizationBillingInfo` then answers `409`.

Only the Data API asks for a card. An organization whose products its agreement grants is never asked for one, and neither the Tile API nor the Map Studio API asks at all, so an embed or a share link, which only an agreement provides, never answers a missing card. In `@mountaya/client` every 402 is a `MountayaBillingError`.

A new organization holds no product until its first card switches on the Data API or its agreement grants its products, so a key carrying `publishing`, `tiles` or `data` answers 402 until then.

Published content of an organization whose agreement no longer includes Map Publishing is withdrawn rather than refused: a share link answers `401`, a published read answers `404`, and published tiles come back empty, so a visitor never learns the owner's agreement.

## Ceilings

A ceiling counts something the organization or the person holds, never a rate. Only the Map Studio API has them. A write past one answers `429` with its entry coded `LIMIT_REACHED`, and `extensions.metadata` names the ceiling as `{limit, allowed, used}`. It carries no `Retry-After`, since no wait lifts it: never retry it and never wait on it. Free a place, or change the agreement, then send the request again. In `@mountaya/client` it is a `MountayaRateLimitError` whose `code` reads `LIMIT_REACHED`, never retried: tell it from a spent rate limit by that code, never by the missing wait.

| `limit` | Operation | What is full | Default | What clears it |
| --- | --- | --- | --- | --- |
| `seats` | `postOrganizationInvitation` | The members the agreement allows, the invitations waiting for an answer counted | Unlimited unless the agreement names a number | Withdrawing an invitation still waiting, removing a member, or changing the agreement |
| `published-itineraries` | `postItineraryPublication`, on a first publish | The itineraries the agreement lets the organization have published at once | None until the agreement names a number | Unpublishing another itinerary, or changing the agreement |
| `published-zones` | `postZonePublication`, on a first publish | The zones the agreement lets the organization have published at once | None until the agreement names a number | Unpublishing another zone, or changing the agreement |
| `webhook-endpoints` | `postOrganizationWebhookEndpoint` | The webhook endpoints the agreement lets the organization hold, enabled and disabled | 2 unless the agreement says otherwise, 6 at most, never unlimited | Deleting an endpoint, or changing the agreement |
| `allowed-domains` | `patchOrganizationSettings`, on a write adding an entry to `safety_rules.domains` | The allowed domains the agreement lets the organization list | 1 unless the agreement says otherwise, which may name any count or no limit | Removing an entry, or changing the agreement. A list over a lowered limit is kept, and its entries may still be edited or removed |
| `pending-invitations` | `postOrganizationInvitation` | The invitations an organization may have waiting at once | 500, which no agreement changes | Withdrawing invitations, or waiting for them to be answered or to expire |
| `personal-itineraries` | `postItinerary`, `postItineraryImport`, `postItineraryDuplicate` | The itineraries a personal space keeps | Three, which no agreement and no card changes | Deleting one of them. An organization has no such ceiling |

## Which refusal you get first

A request wrong in several ways is answered for the first check it fails, and for that one alone. Fix what the answer names and send it again: the next answer names the next problem. Each surface publishes its whole order under "Which refusal you get first", in its contract introduction and at https://docs.mountaya.com/en/apis/conventions/errors/.

| Map Studio API, under a publishable key | Answer |
| --- | --- |
| 1. The body's size | `413` |
| 2. The path and the method | `308` to the canonical path for a `GET` or `HEAD` written with a trailing slash or an empty or dot segment, `404` for any other method; `404` for a path not published; `405` with `Allow` |
| 3. The key: an address that has had too many unknown publishable keys refused within the minute, for a key not resolved moments earlier; then none, unknown, revoked, or a secret key | `429` with `Retry-After`, then `401` |
| 4. The key's organization has been cancelled | `401` |
| 5. The calling page is not an allowed domain | `403` |
| 6. The session token: unknown, expired, minted for another key, absent where required, minted for any surface but `studio-embedded` on a `studio-embedded` operation, minted without `user_id` where `x-acting-user` is `required`, or minted for `studio-embedded` without `user_id` on a `management` operation | `401` |
| 7. The declared parameters, headers and body, all together | `400` |
| 8. `organization_id` in the path names another organization | `403` |
| 9. The organization does not hold the scope's product | `402` |
| 10. The key lacks the scope | `403`. A key carrying `management` carries no other, so send the request under the key that carries the scope |
| 11. The user the token names is not a member, or lacks the role the operation asks | `403` |
| 12. The `Idempotency-Key`, then the limits | `400` for the same key with another request, checked first; a stored answer replayed; `409` coded `IDEMPOTENCY_KEY_IN_USE` or `IDEMPOTENCY_ANSWER_UNAVAILABLE`; then `429` |
| 13. The operation's own checks | `404`, then `403`, then `400`, then `409`, then `429` coded `LIMIT_REACHED`, and last `412`: a stale `If-Match` is answered only for a write that would otherwise go through. The 200 invitations a day per organization are counted here, after the invitation's `400` and role `403`s and before its `409` and ceilings, so only an owner or admin spends them |

- **Data API.** The method (`405`), the key (the unknown-key `429`, then `401`), the organization, the page, the session token, the product (`402`), the scope (`403`), then a missing payment method (`402`), the limits (`429`), the body (`413`, then `400`), the GraphQL protocol, and the fields, whose errors arrive under `200`. A request still running at 30 seconds is a `504` with no data.
- **Tile API.** The method (`405`) and a path not in its canonical form (`308`) come before the credential. Then the key (the unknown-key `429`, then `401`), the organization, the page, the session token, the product (`402`) and the scope (`403`), as above. Then the limits (`429`: for your own clients and the iframe, a spent monthly allowance first, then, for a key sent without a session token or with one minted without `user_id`, the bound on the client's IP address, then the per-minute limit; for a token minted for `studio-embedded`, its member's bound, or, for a token minted without `user_id`, the bound on the client's IP address, then its organization's), then the path, the parameters and the route's own checks: zoom bounds and boundaries (`400`), the overlay allowlist, the overlay time control and `organization_id` (`403`), and a resource the credential cannot view (`404`). Under a share token, the share-token probing `429` comes before the token's `401`, and the limits after it are the bound on the client's IP address, then the bound every link of the link's organization shares.
- **Map Studio API, under a share token.** The token (the probing `429`, then `401`), the page (`403`), the parameters (`400`), the limits (`429`, per client IP address, then per organization that owns the link), then the operation's own checks.

What the order explains:

- **On the Map Studio API, a request whose credential is refused is never read.** The credential comes before the body, so a `401` hides every mistake in the body.
- **A page that is not allowed is a `403` even when the session token is missing too.** The calling page comes before the session token.
- **A key lacking both a session token and a scope is a `401`, not a `403`.** The session token comes before the product and the scope.
- **The product comes before the scope.** A key that lacks the scope in an organization that lacks the product answers `402 PAYMENT_REQUIRED`, not `403`.
- **On the Data API, the payment method comes after the scope.** The same key in an organization that holds the product but has no payment method on file answers `403`.
- **A request refused for its credential, its page, its product, its payment method or its scope is not counted** against the per-minute limit, and neither is a write answered from its `Idempotency-Key`.
- **A credential that could not be checked at all is an opaque `500`**, or, on the Map Studio API and the Tile API, `504` once the request's time budget runs out, never a `401` or a `402`.

Two refusals are worth knowing by cause:

- `401`: no key, a secret key sent where a publishable key belongs, an unknown or revoked key, a key of a cancelled organization, or a session token that is absent where required, malformed, expired, minted for another key, minted for any surface but `studio-embedded` on a `studio-embedded` operation, minted without `user_id` on an operation that acts as a user, or minted for `studio-embedded` without `user_id` on a `management` operation.
- `403` for the calling page: when a request names an `Origin` or `Referer`, a page that is neither one of Mountaya's own nor in the organization's allowed domains is refused, an empty list allowing none. A request naming no page is not checked: one from a server, and one from a page whose `no-referrer` policy strips the `Referer` from a request carrying no `Origin`, such as an image or a tile. The list is no access control on the key: the key and, when required, the session token gate a request. An empty list lets no page but Mountaya's own call the API or frame the Map Publishing iframe: list each site, and `localhost:<port>` while developing, which the `allowed-domains` limit does not count. The `mountaya-tile-api` skill, `references/safety-rules.md`, has the rule.

## Rate limits

Counted in fixed windows, a minute for every limit but the hourly one on webhook redeliveries and the daily ones on invitations and on creating organizations, so a burst spanning a boundary can reach twice a ceiling before anything is refused. The Data API and the Tile API count per organization, across every key it holds; the Map Studio API counts its costliest operations per user and per organization. A request from Mountaya's web application, made by a person signed in to it rather than with a key, counts toward none of the Data API's and the Tile API's limits, and is held to bounds of its own, counted per person. On the Map Studio API it is held to the per-user limits like any other, and the invitations it sends count toward the organization's 200 a day.

"Per client IP address" counts the requests from one client IP address, an IPv6 address counted by its `/64` prefix, so the addresses of one network share a count.

**Only your own clients and the Map Publishing iframe count.** Requests are recorded under the surface they come from. The iframe's tiles are `embedding`, recorded apart so the usage shows them, and counted as `api`'s are, since what tells them apart, Mountaya's own origin under the key, is something any server can send. Mountaya's other surfaces are recorded apart, visible in the organization's usage, and never counted: `studio-embedded`, an Embedded Studio on its `studio-embedded` session, while the organization holds that product (without it, such a session counts as `api`); `studio-online`, Map Studio in Mountaya's web application; and `share`, a share link, drawing tiles. Each is held to abuse bounds instead, in the table below. Only `api`, your SDK or any client under your keys, on both APIs, `mcp` on the Data API, a request through the MCP Server, and `embedding` on the Tile API count toward the per-minute limits, the monthly allowances and the invoice. The Tile API's base map is the exception on every surface, the iframe's included: a terrain's style, its sources' tiles, its sprites and glyphs, and the elevation raster are recorded under the resource type `terrain`, never counted, and held to 6,000 a minute per client IP address alone.

| Surface | Standard ceiling | Set by the agreement |
| --- | --- | --- |
| Share links, their tiles | 600 a minute per client IP address, then 60,000 per organization that owns the link | No |
| Embedded Studio, its Data API requests | 300 a minute per member its `studio-embedded` token names, or per client IP address for a token minted without `user_id`, then 3,000 per organization | No |
| Embedded Studio, its tiles | 6,000 a minute per member, or per client IP address for a token minted without `user_id`, then 60,000 per organization | No |
| Mountaya's web application | 300 Data API requests, 6,000 tiles and 3,000 Map Studio API reads a minute per person | No |
| Data API, your own clients (and therefore the MCP Server) | 60 requests a minute per organization, each request carrying up to four root fields | Yes |
| Tile API, your own clients and the iframe | 600 requests a minute per organization, specifications included | Yes |
| Tile API, your own clients and the iframe, per client IP address, before the row above | A key sent without a session token, or with one minted without `user_id`, the iframe's included: the larger of 120 a minute and a quarter of the organization's per-minute limit, and none while that limit is unlimited. A request refused here spends nothing of the organization's limit | The bound follows the organization's limit |
| Tile API, the base map, on every surface | 6,000 a minute per client IP address, recorded under `terrain` and never counted toward the rows above or an allowance | No |
| Map Studio API, reads | Under a key alone, or with a session token minted without `user_id`, 600 a minute per client IP address; with a session token naming a user, 1,200 a minute per user; under a share token, 600 a minute per client IP address. Each before 6,000 a minute per organization (the one that owns the link, for a share token), the reads with a token naming a user counted apart. A read refused by the first ceiling spends nothing of the second | No |
| Map Studio API, `postOrganization` | 10 a minute and 50 a day per user | No |
| Map Studio API, billing | The reads the payment provider answers as they are asked (`getOrganizationBillingInfo`, `getOrganizationBillingPaymentMethods`, `getOrganizationBillingInvoices`, `getOrganizationBillingPromotionCode` and `postOrganizationBillingProvision`) 60 a minute per user and 300 per organization; the billing writes it makes 30 a minute per user and 300 per organization, an allowance apart from the reads'. The reads count toward the read limits above as well | No |
| Map Studio API, webhooks | Resends, tests and redeliveries (`postOrganizationWebhookDelivery`) 30 a minute per user, then 300 a minute per organization; a redelivery, a request naming `since`, 10 an hour per user and 30 an hour per organization besides, checked after the first. Endpoint writes (`postOrganizationWebhookEndpoint`, `patchOrganizationWebhookEndpoint`, `deleteOrganizationWebhookEndpoint`) 30 a minute per user, then 300 a minute per organization, one allowance for the three | No |
| Map Studio API, the costliest operations | Itinerary exports (`getItineraryExport`) 60 a minute per client IP address under a key alone, a session token minted without `user_id` or a share token, and 60 a minute per user under a session token naming a user, checked before the read limits above; import and preview 10 a minute per user and 60 per organization; the requests imports send the routing engine 4,000 a minute per user and 24,000 per organization, one allowance for the two, every request counted, a route, an analysis of a freehand line and each half of an analysis the engine could not make whole: while it runs a preview holds 1,188 and a confirm one per segment of its draft plus 120, and once it ends it is charged the ones it sent, checked after the import limit; itinerary copies (`postItineraryDuplicate`) 30 a minute per user and 300 per organization; routed segment writes 120 and 1,200; zone writes 30 and 300; agent run starts 10 and 100; agent run inputs (`postAgentRunInput`) 120 and 1,200; agent request bodies, `postAgentRun` and `postAgentRunInput` together, 8 MiB a minute per user and 80 MiB per organization, a request counting the bytes of its body, checked after the starts and inputs; agent run feedback (`postAgentRunFeedback`) 60 and 600; collaboration signals 1,200 per user; stream opens 60 and 1,200; open streams 20 at once per user, 50 per client IP address and 1,000 per organization, a stream giving its place back when it ends; invitations 30 a minute per user and 200 a day per organization, those sent from the web application included, counted only once the caller is known to be an owner or admin of it | No |

These figures are a snapshot of contract `v0.10.0` taken 2026-11. An agreement can raise, lower or remove the Data API's and the Tile API's, and no read made with a key returns the figures it sets: size concurrency from the standard figures and treat a `429` as the signal. Check https://docs.mountaya.com/en/apis/conventions/rate-limits/ before quoting a number.

Every organization also holds a monthly allowance on the Data API, which the MCP Server's calls count toward, and on the Tile API: 300,000 and 2,000,000 by default, unless its agreement sets another figure or leaves it unlimited. On the Data API it counts the root fields answered without an error over the organization's billing period, the calendar month in UTC from the 1st to its last day, whatever the organization pays by, so a query asking two root fields counts two once both are answered. On the Tile API it counts the tiles served to the organization's own clients and to the iframe, the base map excepted. Mountaya's other surfaces never count toward it and are never refused for it. Once it is spent, every request it counts answers `429` with `Retry-After`, the whole seconds until the next period begins. It is checked before the per-minute limit, so a request it refuses is not counted there.

Every `429` but a ceiling's carries `Retry-After`, the whole seconds until the limit lifts, at least 1: at most 60 for a per-minute limit, the seconds left in the hour for the hourly one, the seconds until the next day begins in UTC for a daily one, and the seconds until the organization's next billing period begins for a spent allowance. A `429` coded `LIMIT_REACHED` is a ceiling, which no wait lifts, and carries none (see [Ceilings](#ceilings)). A limit counts a request when it arrives, so a refused request counts in its window too. Every limit is best effort: a request that cannot be counted is allowed.

Two of the Map Studio API's limits count what a request weighs rather than the request. The agent request bodies count their bytes, in full when they arrive. The routing of imports counts the requests an import sends the routing engine: while it runs it holds the most it may send, which is what it is admitted on, and once it ends, whatever its answer, it is charged the ones it sent, a few dozen for a preview of a recording on mapped ways and none for a confirm refused before it routes. An import sends at most 120 requests to analyse in parts a line the engine could not analyse whole, in rounds: every line it could not analyse whole is split in two before any half is split again, the lines first in the file or the draft first where the 120 run out within a round. Past them, a stretch left unanalysed has an unknown surface, way type and difficulty. A request refused for its weight counts what it weighed or held. None weighs or holds more than its limit allows in a minute, so one refused for its weight fits once the minute `Retry-After` names has turned.

Some addresses are limited on their own, outside those quotas:

| What | Limit |
| --- | --- |
| `POST /v1/sessions`, per client IP address | 60 refused requests a minute. Only a refusal counts, so a backend minting for many users from one address is never held to it while its requests succeed |
| `POST /v1/sessions`, per secret key | A secret key whose requests are refused ten times within a minute (`401`, `404`, or `403` for the publishable key) is refused with `429` for the rest of that minute, even on a correct request |
| `POST /v1/sessions`, per secret key and `user_id` | A `user_id` refused with `403` ten times within a minute is refused with `429` for the rest of that minute. It never counts toward the secret key's own lockout, so a token asked for someone who left the organization does not lock out the tokens asked for everyone else |
| `POST /v1/sessions`, per secret key and `surface` | A `surface` refused ten times within a minute is refused with `429` for the rest of that minute: for `studio-embedded`, the `402` of an organization without Embedded Studio and the `403` of a publishable key without the `studio-embedded` scope, and for `mcp`, the `403` of anyone asking for it but Mountaya's MCP server. It never counts toward the secret key's own lockout, so pages still asking for a `studio-embedded` token after the agreement dropped Embedded Studio do not lock out the tokens asked for any other surface |
| `POST /v1/sessions`, tokens minted | 6,000 a minute per secret key. A token returned again is not counted |
| `POST /v1/organizations/lookup` | 60 a minute per client IP address |
| The MCP Server's OAuth exchange | 60 a minute per client IP address or per token, 6,000 a minute per end-user address, and 10 a minute per verified identity |
| The MCP Server's client registration (Dynamic Client Registration) | 600 a minute per client IP address |
| The signed download URL returned by `exportItinerary` | 60 downloads a minute from one address, then 6,000 a minute across the URLs one organization's keys minted, or 3,000 a minute across the URLs one person minted signed in to Mountaya's web application, counted once a link is known to be genuine |

Minting a session token spends neither the Data API nor the Tile API quota.

On the Tile API a request the route itself refuses (a `400`, an overlay `403`, a `404`) still counts toward the limit, and so do a `HEAD`, a specification and the layer catalog, which are never counted as usage. A share link spends nothing of the organization's limit: it is held per client IP address, then across every link of the organization that owns it, by bounds of its own.

Share-token probing is bounded per client IP address too. A share token not resolved moments earlier, from an address that has had 60 unknown share tokens refused within the minute, answers `429` with `Retry-After`, the seconds left in that minute. A share token resolved moments earlier is never refused this way.

Every surface bounds publishable-key probing the same way. An address that has had 60 unknown publishable keys refused within a minute, a key refused again within seconds counted once, has every key not resolved moments earlier answered `429` with `Retry-After`, the seconds left in that minute, before the key's `401` and with no rate-limit fields. A key resolved moments earlier keeps working.

## Rate-limit headers

The Data API and the Tile API send the IETF `RateLimit-Policy` and `RateLimit` fields on every answer the limits weighed, under a key, so a client sees a limit coming: a success, a `429` and a refusal made after the limits. A refusal made before them (the credential, the page, the product's `402`, the scope's `403`) carries neither. The Tile API sends them under a share token too. The Map Studio API sends neither.

```text
RateLimit-Policy: "minute";q=60;w=60, "month";q=300000;w=2678400
RateLimit: "minute";r=59;t=42, "month";r=299000;t=86400
```

| Policy | What it counts | Where |
| --- | --- | --- |
| `minute` | Your own clients' per-minute limit, in requests, the iframe's tiles included | Both |
| `month` | Your own clients' monthly allowance: root fields answered without an error on the Data API, tiles on the Tile API, the iframe's included | Both, unless the agreement leaves the allowance unlimited |
| `address` | The bound on one client IP address: on the Tile API, for a key sent without a session token or with one minted without `user_id`, the iframe's included, and for a share token; on both APIs for a `studio-embedded` token minted without `user_id` | Both |
| `member` | The bound on the member a `studio-embedded` token names | Both |
| `studio-embedded` | The bound every `studio-embedded` token of the organization's keys shares | Both |
| `share` | The bound every share link of the organization that owns the link shares: 60,000 tiles a minute | Tile API |

`RateLimit-Policy` gives each policy's quota `q` and window `w` in seconds; `RateLimit` gives, in the same order, what is left `r` and the seconds until the window resets `t`. A refused request has already spent its place, so `r` reads `0` on a `429`. Neither field is sent on a tile a shared cache may store, and a figure that cannot be read at that moment leaves its entry out. Read them to report where a limit stands; never pace requests against them as a budget, since the agreement's figures can move.

## What counts as Data API usage

Data usage is recorded under one of four surfaces, which `getOrganizationUsageData` reports and filters by:

| Surface | What | Counts toward the Data API's limit, allowance and invoice |
| --- | --- | --- |
| `api` | A request to the Data API with a session token minted for `api` | Yes |
| `mcp` | A request made through the MCP Server | Yes |
| `studio-embedded` | Every request an Embedded Studio makes with its session token minted for `studio-embedded`, and the routing a Map Studio API write does under a key: a routed segment, an import preview and confirm, a zone computed from a source | No, while the organization holds Embedded Studio; without it, a `studio-embedded` session's requests are recorded and counted as `api`. Recorded and never billed. The studio's Data API requests still need `data` and the Data API product, and are held to 300 a minute per member and 3,000 per organization; the writes are held to the Map Studio API's own limits |
| `studio-online` | What Map Studio in Mountaya's web application asks, and its routing writes, recorded under the organization the person has open | No. Held to 300 a minute per person |

Tile usage, `getOrganizationUsageTiles`, is recorded under `api` and `embedding` (the Map Publishing iframe), both counted, and `studio-embedded`, `studio-online` and `share`, none of them counted. The base map is recorded under the resource type `terrain` on whichever surface asked for it, and never counted. Data usage resource types are kebab-case: `analyze-geometry`, `directions`, `export-itinerary`, `geocode`, `isochrones`, `itinerary`, `matrix`, `pois`, `reverse-geocode`, `search`, `suggestions`, `terrain-grid`, `terrain-profile` and `terrain-samples`. Every figure names what its request asked for: a request that names nothing, such as a body that is not a JSON object, is not recorded.

Every figure of both reports also names the SDK its requests named in `X-Mountaya-Client`, as `client_name` (`sdk-typescript`, `sdk-swift`, `sdk-kotlin`, `sdk-dart`, or `unknown` for a request that named none), and that SDK's version, as `client_version`: each SDK's ten highest versions in each series of figures (one operation or kind of resource, surface, metric where there is one, and status class) as themselves, every lower one summed under `older`, and `null` for a version not in the form `MAJOR.MINOR.PATCH`; figures added across series still name the ten highest of what they add whole. Neither changes what counts: whether a request counts never depends on the SDK it names. A report carries a figure only on the days a combination recorded usage, never a `0`.

Only what was answered without an error counts toward the allowance and the invoice, so a refused or failed request is never invoiced: a Data API request past its 30-second budget (`504`), and a `search` whose every enabled target failed, among them. On the Tile API a `HEAD` and a specification are never counted.

## Retry policy

| Answer | What to do |
| --- | --- |
| `429` coded `LIMIT_REACHED` | Never retry and never wait: it is a ceiling, a count of something held, and it carries no `Retry-After`. Tell the user which ceiling `extensions.metadata` names and what frees a place (see [Ceilings](#ceilings)) |
| Any other `429` | Wait `Retry-After`, plus up to a second of jitter, then send it again, when the wait fits a minute's budget for the call. A longer wait is a spent monthly allowance, which lifts when the organization's next billing period begins, or the daily limit on invitations or on creating organizations, which lifts when the next day begins in UTC: do not wait, tell the user when it lifts. Under a share token, a short one is the bound on the client's IP address or the bound on an address that has had 60 unknown share tokens refused within the minute. On any surface, a short one answered where the key's `401` would be is the bound on an address that has had too many unknown publishable keys refused: fix the key rather than retrying |
| `409` coded `IDEMPOTENCY_KEY_IN_USE` | The first request with that key is still running. Wait its `Retry-After` (1 s) and send it again with the same key |
| `409` coded `IDEMPOTENCY_ANSWER_UNAVAILABLE` | Never retry. The write was made, and its answer cannot be given again: it was too large to keep, or a `5xx` answered after the write. `extensions.metadata` gives its `status`, and its `location` and `etag` where it had them. Read the resource again; a new key would make the write twice |
| `409` coded `REDELIVERY_IN_PROGRESS` | Do not send it again at once: another redelivery to the same endpoint still runs, and `extensions.metadata` is its trigger. Ask again once it is over (`mountaya-webhooks` skill) |
| `409` with any other code | Do not retry: it is a state that waiting does not clear. Read `extensions.metadata` |
| `412 PRECONDITION_FAILED` | Never retry. Read the resource again, decide what the write should be now, and send it with the new `ETag` |
| `502`, `503`, `504`, or a dropped connection | Send a read again, or a write with the same `Idempotency-Key`. No operation answers a `502`: one comes from a proxy on the way. A `503` with `Retry-After` is waited like a `429`. The four event streams answer one, `Retry-After: 1`, before any event, while their events or the caller's access cannot be reached for a moment: open the stream again from the last event received, and nothing is missed. `@mountaya/elements` reopens an agent run's stream on it for up to two minutes, and a collaboration feed's without end. A `5xx` answered before the write was made released the key, so the repeat runs it; one answered after the write kept it, so the repeat is the `409` coded `IDEMPOTENCY_ANSWER_UNAVAILABLE`. Either way the write is made once. A write sent without a key may have been made: do not repeat it blind |
| `500` | Do not retry. Report it with its `X-Request-Id`. A keyed write that failed this way is made once whatever comes next: a repeat under the same key runs it only where the failure came before the write |
| Any other 4xx | Do not retry. It is a statement about the request, the key or the organization |
| `401` on a client that worked minutes earlier | The session token expired. Mint a new one; do not retry the old one |

Every wait of one call comes out of one budget of about a minute; a wait that does not fit is not taken. On repeated `504`s from the Map Studio API, ask for less: fewer waypoints, a smaller box, a narrower page.

`scripts/session.py` and the `mountaya-data-api` scripts apply this schedule through the shared helper: they log each answer's `X-Request-Id` and rate-limit fields on stderr, draw one `Idempotency-Key` per write, and stop rather than wait past a minute. `@mountaya/client` retries on its own in the same way, so do not wrap it in a second loop.

## Traps to avoid

- Reporting every 402 as "your agreement does not include this". On the Data API, a 402 whose message says no payment method is on file is fixed in minutes, by an owner or admin of the organization adding one.
- Debugging an embed or a share link that shows the map unavailable as a payment problem. Only an agreement provides them, and an agreement never asks for a card: check for a `402`, a product the agreement does not include, or a `429` whose `Retry-After` runs to the organization's next billing period, a spent monthly allowance. For the Map Publishing iframe, check that the site is listed in the organization's allowed domains too: the iframe is framed only by a listed site.
- Looking for `LIMIT_REACHED` on a 402 or a 403. A ceiling is a `429` coded `LIMIT_REACHED` with no `Retry-After`; every 402 carries `PAYMENT_REQUIRED`, and only the message tells those apart.
- Retrying or waiting on a `429` coded `LIMIT_REACHED`, or reading its missing `Retry-After` as "retry now". No wait lifts a ceiling: free a place or change the agreement. Tell it from a spent rate limit by its code.
- Reading the HTTP status alone on the Data API. Field validation arrives under `200 OK`.
- Reading the input field path from `errors[].path` on the Data API. It is at `errors[].extensions.path`.
- Debugging a 402 as a scope mistake, or a 403 as a billing one, without checking the ordering facts above.
- Retrying a `429` from `POST /v1/sessions` in a tight loop. A wrong key pair keeps failing, and ten refusals in a minute lock the secret key out for the rest of it.
- Retrying a `429` on your own schedule instead of its `Retry-After`, or waiting one that runs to the next day or the next billing period.
- Sending a write again with a new `Idempotency-Key`, or with none. It runs a second time, and a create makes a second resource.
- Retrying a `412` unchanged. The `ETag` it named is stale and stays stale.
- Reading `RateLimit` as a quota to spend down. It reports; the `429` and its `Retry-After` decide.
- Reading a Tile API `429` with a short `Retry-After` under a share token as a spent allowance. A share link counts toward no allowance: it is the bound on the client's IP address, named `"address"` in the `RateLimit` field, or the share-token probing bound, a page presenting many dead links. Fix the links.
- Minting the studio's token without `surface: "studio-embedded"`. Every studio host refuses it before its first request, and every `studio-embedded` operation answers it `401`; only the Map Publishing iframe needs no such token.
- Treating a 404 as proof that an id does not exist.
