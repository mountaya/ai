# Requests and answers on the Map Studio API

Read this before writing through the Map Studio API, before sending a write again, and before paging a listing. These rules hold on every operation, so no operation repeats them. They are a snapshot of contract `v0.7.0` taken 2026-10, set out in the contract's introduction under "Requests and answers" and "Pagination" at https://entire.com/et/mountaya/schemas, and per operation at https://docs.mountaya.com/en/apis/map-studio/reference/.

## Contents

1. [Request ids](#request-ids)
2. [Idempotent writes](#idempotent-writes)
3. [Conditional writes](#conditional-writes)
4. [What a write answers](#what-a-write-answers)
5. [Absence and state](#absence-and-state)
6. [Listings](#listings)
7. [Paths, methods and bodies](#paths-methods-and-bodies)
8. [When a change takes effect](#when-a-change-takes-effect)
9. [Event streams](#event-streams)
10. [Renamed in contract v0.7.0](#renamed-in-contract-v070)
11. [Traps to avoid](#traps-to-avoid)

## Request ids

Every answer of every surface carries `X-Request-Id`, 32 lowercase hexadecimal characters Mountaya chooses: a success, a refusal, a redirect and the opening of a stream alike. A value a request sends is never echoed back. Quote it when reporting a problem; `@mountaya/client` carries it as `requestId` on every error the API answered, and a `MountayaConnectionError`, which no answer came back to, carries none.

## Idempotent writes

Every `POST`, `PATCH` and `DELETE` takes an `Idempotency-Key` header, except `POST /v1/sessions`, which a repeat answers from the token it already minted, `POST /v1/organizations/lookup`, which writes nothing, and the two collaboration signals, `postItineraryCollab` and `postZoneCollab`, which a repeat restates. The Data API and the Tile API take no write and no key.

- Draw one key per logical write, before the first attempt, and send it unchanged on every retry. A UUID is the usual choice; any 1 to 255 printable ASCII characters without a space are accepted.
- Two requests are the same when their method, path, query and body are, and the media type of their `Content-Type` with its `charset`. `If-Match` is not compared, so a write sent again with a fresh tag after a `412` takes a new key: under the old one it is answered the `412` again.
- The same key with another request is a `400` at `["request", "headers", "Idempotency-Key"]`, and nothing runs. This is checked first, whether or not the first request still runs.
- The same key with the same request is answered with the first answer, its `Location` and `ETag` included, marked `Idempotent-Replayed: true`. Nothing runs again and no limit counts it again.
- The same key while its first request still runs is a `409` coded `IDEMPOTENCY_KEY_IN_USE`, with `Retry-After: 1`: send it again once that has passed.
- The same key after a write that was made and whose first answer cannot be given again is a `409` coded `IDEMPOTENCY_ANSWER_UNAVAILABLE`, every time. That is a first answer too large to keep whole, or a `5xx` answered after the write was made. `extensions.metadata` is `{status, location?, etag?}`: the status the first answer carried, from `200` to `599`, and its `Location` and `ETag`. After a `5xx`, creating an organization, an invitation, a publishable key, an itinerary, an itinerary imported from a file, a copy of an itinerary, a zone, a collection or a webhook endpoint still names what it made at `location`. Read the resource again, at `location` where the write created one, and never send the write under a new key, which would make it twice. `@mountaya/client` raises it as `MountayaIdempotentAnswerUnavailableError`, a `MountayaConflictError` carrying that `answer`, and never asks again.
- A key is held 12 hours, for the credential that sent it (the key and the user its session token names) and for that operation.
- A `429` stores nothing and releases the key. A `5xx` answered before anything was written releases it too, so a retry runs the write again; a `5xx` answered after the write was made keeps it, and every repeat is the `409` above.
- Keys are best effort: while Mountaya cannot record one, the write runs as if it carried none.
- Without a key, a write runs every time it is sent. `x-idempotent` on the operation says whether that is harmless.

## Conditional writes

`Itinerary`, `ItineraryWithDetails`, `Zone`, `Collection`, `Organization`, `OrganizationSettings`, `PublishableKey`, `AiProviderConfig` and `WebhookEndpoint` carry an `etag`, and every answer returning one carries the same value in an `ETag` header. It is opaque, and it moves whenever what that read returns moves: an itinerary's moves on every write to it or to its parts, and an organization's settings are versioned apart from its name.

Send it back as `If-Match` (one tag, or `*`) on the `PATCH` and `DELETE` of those resources, on every write to an itinerary's segments, segment groups, waypoints and publication, and on every write to what a collection holds. When the resource has moved on, the write is refused `412` coded `PRECONDITION_FAILED` with the current `ETag`, and nothing changes. Without `If-Match`, a write replaces what is there. The tag is compared last: a resource the credential cannot see is a `404` first, so a tag never tells more than a read would, then a role the act needs is a `403`, a value the operation refuses a `400`, a conflict a `409` and a ceiling its `LIMIT_REACHED`, and a stale tag is a `412` only for a write that would otherwise go through.

## What a write answers

A write answers the resource whose read it changed, as that read returns it.

| Write | Answer |
| --- | --- |
| Creates a resource | `201` with a `Location` header naming it, and the resource |
| Creates a part of an itinerary: a segment, a split, a segment group, a waypoint | `201` with `Location`, the whole `ItineraryWithDetails`, and the part named at `extensions.metadata.created.id` |
| Any other write to a segment, a segment group, a waypoint or the publication, a removal included | `200`, the whole `ItineraryWithDetails` |
| Adds to, changes or removes from what a collection holds | `200`, the `Collection` |
| Revokes a publishable key (`deleteOrganizationPublishableKey`), one already revoked included | `200`, the revoked `PublishableKey` and its `ETag` |
| Only removes something else | `200`, `data: null` |
| Starts or answers an agent run (`postAgentRun`, `postAgentRunInput`, `postAgentRunFeedback`) | `202`: the run goes on after the answer |

## Absence and state

- `404` means the identifier names nothing this credential may see. A resource you may not view and one that does not exist answer alike.
- A thing that may simply not be there, an itinerary's or a collection's share link, or the organization's AI provider configuration, reads `200` with `data: null` when it is absent.
- A state that forbids an act is a `409`. The shape of an itinerary's chain is one: merging the last segment of a chain, or two segments of different modes or of different groups, deleting a segment inside the chain, and grouping a segment that belongs to another group are each a `409` coded `CONFLICT`, where they were a `400`.
- A body a write refuses is a `400` before any collaborator's lock is looked at, so a malformed edit is told what is wrong with it even while another member holds the part.
- An act on a state that is already so is a `200` that changes nothing: unpublishing what is not published, removing a share link that is not there, revoking a revoked key, removing someone who is not a member, withdrawing or declining an invitation already gone, deleting an AI provider configuration that is not set.
- A `DELETE` of a resource that does not exist, an itinerary, a zone or a segment, stays a `404`. A delete sent again with the same `Idempotency-Key` is answered with its first `200`.

## Listings

Every listing of what an organization or its members create pages by cursor. A catalog and a usage series do not page: they return the whole of what they cover.

- `limit` is the page size, 1 to 100, and 50 when omitted. `cursor` is the `next_cursor` the previous page reported at `extensions.metadata.pagination`, which is `{limit, next_cursor}`.
- The listing ends when `next_cursor` is `null`, and only then: a short page is not the end, and neither is an empty one, since a page is cut before what the credential may not see is left out of it. Follow every cursor a page names.
- A cursor is opaque, at most 1024 characters, and bound to the operation, the filters and the `sort` of the request that issued it, to the scope it listed and to the tier of its credential, a key alone or a key with a session token. Ask for the next page the same way: a cursor sent otherwise, or altered, is a `400` at `["request", "query", "cursor"]`.
- There is no `offset` and no `total`: nothing counts the whole listing.
- A listing filters by query parameters named after the field (`organization_id`, `status`, `is_private`), by `updated_since`, and by `q`, which matches part of a name without regard to case. It orders by one `sort` key from the list the operation declares, descending with a leading `-`, ties broken on `id`. A query parameter the operation does not declare is a `400`.
- An item whose sort key does not change is never skipped or served twice between pages, and the read tiers apply on every page as on the first.

## Paths, methods and bodies

- The methods are `GET`, `POST`, `PATCH` and `DELETE`, and `HEAD` on every path that takes `GET`. There is no `PUT`: a change is a `PATCH`, a merge where `null` clears a stored value.
- A state a resource is in is a resource of its own, such as `.../publication` and `.../share-link`: `POST` sets it or returns it as it stands, `GET` reads it, `DELETE` removes it. An action is a `POST` to a verb under the resource it acts on, such as `.../split`, `.../convert` or `.../rotate`.
- A `DELETE` takes no body and removes one item.
- Request bodies are closed: a field an object does not declare is a `400` naming it, never silently dropped. A field's name is matched exactly, so `Name` is not `name`. A body that names a field twice, or holds text that is not valid UTF-8 (a lone surrogate escape included, which a JavaScript, Dart or Kotlin string can carry), is a `400` too: send each field once, with well-formed text.
- A path written other than in its canonical form, with a trailing slash or an empty or dot segment, is a `308` to the canonical path for `GET` and `HEAD`, query string kept, and a `404` for any other method, so a write is never redirected. A method the path does not take is a `405` whose `Allow` header names the ones it does.
- Each operation runs under a time budget, `x-timeout-ms`: 30 seconds, and 55 on `postItineraryPreview` and `postItineraryImport`. Past it the answer is a `504`. Wait a little longer than the budget before giving up on your side.
- `Accept-Language` selects the language of every error `message` and of the names a read localizes. It never changes a shape, an identifier or a code.

## When a change takes effect

Mountaya answers every request by the state it reads as the request arrives. Revoking a key, narrowing its scopes, taking an itinerary's or a zone's publication down and removing or rotating a share link govern the next request Mountaya answers. A shared cache between the caller and Mountaya may still serve an answer it already holds until its `Cache-Control` lifetime runs out, and only public answers are stored that way: a published itinerary read and its pace, and a published zone read, for at most 6 minutes each (`max-age=300`, `stale-while-revalidate=60`), the Map Studio API's layer catalog for at most 25 hours, a public tile or specification on the Tile API, and its layer catalog under a key or a share token, for at most 5 minutes, and a base-map answer on the Tile API for as long as Mountaya's base-map provider labels it. Everything else is `private`.

## Event streams

The four event streams, `getAgentRunEvents`, `getItineraryEvents`, `getZoneEvents` and `getOrganizationEvents`, run under no time budget and end with their credential. When the session token a stream was opened with expires, or the key is revoked, the stream writes a `reconnect` event naming why (`credential-expired` or `credential-revoked`) and closes. Reopen it at once with a fresh session token and `Last-Event-ID`, and nothing is missed; a `401` on the reopen means the credential is gone for good. A comment line every 15 seconds is a heartbeat: discard it.

## Renamed in contract v0.7.0

Code or memory written for v0.6.0 calls what no longer exists. Nothing is kept for compatibility.

| v0.6.0 | v0.7.0 |
| --- | --- |
| The `X-User-Id` header | The session token, minted with `user_id` |
| `/v1/users/{user_id}/organizations`, `/v1/users/{user_id}/preferences` | `/v1/me/organizations`, `/v1/me/preferences` (`getMyOrganizations`, `getMyPreferences`, `patchMyPreferences`) |
| `/v1/users/{user_id}/collections` and the other per-owner collection listings | `GET /v1/collections`, filtered by `organization_id`, `itinerary_id` or `zone_id` |
| `PUT` on an organization or a member | `PATCH` (`patchOrganization`, `patchOrganizationMember`) |
| `.../ai-config`, `putOrganizationAiConfig` | `.../ai-provider-config`: `postOrganizationAiProviderConfig`, then `patchOrganizationAiProviderConfig` |
| `.../publish` | `.../publication` |
| `.../share`, `.../share/rotate` | `.../share-link`, `.../share-link/rotate` |
| Invitations as members (`postOrganizationMembers`) | Invitations of their own: `postOrganizationInvitation`, and `getMyInvitations`, `postMyInvitationAccept`, `deleteMyInvitation` for the person invited |
| `postItinerarySegmentInsert` | `postItinerarySegment` with `before_segment_id` |
| `patchItinerarySegmentMode` | `postItinerarySegmentConvert` |
| A batch removal from a collection with a body of ids | One `DELETE` per item (`deleteCollectionItinerary`, `deleteCollectionZone`) |
| `getOrganizationItinerariesEvents` | `getOrganizationEvents`, which carries zone and collection changes too |
| `.../billing/setup-intent` | `.../billing/payment-methods/setup` |
| `offset` and `total` | `cursor` and `next_cursor` |
| `Itinerary.segment_count` | `count.segments` |
| `OrganizationMember.id` | `user_id` |
| `idempotency_key` in the body of `postAgentRun` | The `Idempotency-Key` header |

The contract's changelog names every change: `CHANGELOG.md` at https://entire.com/et/mountaya/schemas.

## Traps to avoid

- Drawing a new `Idempotency-Key` for a retry. The retry then runs as a second write.
- Sending a write again under a new key after a `5xx`. Send it under the same key: it runs again if nothing was written, and is answered the `409` coded `IDEMPOTENCY_ANSWER_UNAVAILABLE` if the write was made.
- Sending a write again after that `409`, under any key. The write landed: read the resource instead, at `location` where the write created one.
- Sending a write again with a fresh `If-Match` under the key that met the `412`. The key replays the `412`: a new tag takes a new key.
- Reusing one key for two different writes. The second is a `400`.
- Retrying a `412` with the same `If-Match`. Read the resource again first.
- Stopping a listing at a short or an empty page, or computing pages from a count. Follow `next_cursor` until it is `null`.
- Reading an unpublished itinerary or a rotated link from a CDN in the first minutes and calling it a bug. Mountaya answered the next request; the cache served its copy.
- Sending a cursor with other filters or another `sort` than the request that issued it.
- Sending an extra field "just in case". Bodies are closed, so it is a `400`.
- Following a `308` with a write, or sending a write to a path with a trailing slash. A write to a non-canonical path is a `404`.
- Treating a `200` with `data: null` from a read as an error. It says the thing is not there.
- Holding an event stream open past its token's expiry and reading the close as a failure. Reopen on `reconnect` with a fresh token and `Last-Event-ID`.
