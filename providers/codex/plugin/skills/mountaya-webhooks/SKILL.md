---
name: mountaya-webhooks
description: >-
  Mountaya webhooks: the signed webhook events Mountaya POSTs to an
  organization's endpoints, the admin unit's webhook operations that manage
  endpoints, events and deliveries, and the task behind each event type. Use
  when receiving Mountaya webhooks, verifying the Mountaya-Signature header,
  choosing the event types an endpoint is sent, handling retries, duplicates
  and ordering, recovering missed events with a resend or a redelivery, or
  finding which API call or SDK method emits an event.
allowed-tools: Bash(python3:*) Read
---

# Mountaya webhooks

Every change Mountaya keeps in an organization is recorded as a webhook event, and Mountaya delivers each one, signed, to the endpoints the organization subscribed to its type. This skill covers the receiving side and the admin unit's webhook operations: `new MountayaAdmin(mountaya).webhooks` in TypeScript, and `client.admin.webhooks` in Swift, Kotlin and Dart. Credentials, request conventions and rate limits live in the `mountaya-auth` skill and are not restated here.

## Pinned facts

- **Signature.** Every delivery carries `Mountaya-Signature: t=<unix seconds>,v1=<hex>`. `v1` is the lowercase hexadecimal HMAC-SHA256 of `<t>.<raw body>`, keyed by the endpoint's whole secret, `whsk_` prefix included, as UTF-8 bytes. While a rotated secret overlaps its successor, for up to 7 days, the header carries two `v1`, one per secret: a delivery verifies when one of them matches, compared in constant time. Refuse a `t` more than 300 seconds from your clock, either way. `Mountaya-Event-Id`, `Mountaya-Event-Type` and `Mountaya-Delivery-Attempt` restate the body and are not signed.
- **The secret** is answered once by the API, by `postOrganizationWebhookEndpoint`, and by no read of it. An owner or an admin reveals it again, and rotates it, signed in to Mountaya's web application. One rotation's overlap at a time: while the replaced secret still signs, another rotation keeping an overlap is refused (`409` coded `SECRET_ROTATION_IN_OVERLAP`); a rotation with no overlap is always taken and stops every earlier secret at once, for a secret that leaked.
- **An endpoint's URL is never in an event.** `organization.webhook_endpoint.*` events carry the URL's `host` alone, since a receiver's URL is often a credential of its own; `getOrganizationWebhookEndpoint` reads the URL.
- **At least once, in no promised order.** The same event can arrive more than once, always with the same `id`, and events about one resource can arrive in any order. Every `id` is a time-ordered UUIDv7.
- **`version` grows with every change, the delete included.** The `deleted` event of an itinerary, a zone, a collection or an AI provider configuration carries one past the last version the resource held. An endpoint's `organization.webhook_endpoint.failing` and `.recovered` are signals about its deliveries and carry its version unmoved.
- **From a call to its events.** An event an API request caused carries that request's `X-Request-Id` as `request.id`, and `getOrganizationWebhookEvents` finds every event one request recorded with `request_id`. `request` is `null` only where Mountaya made the change on its own: a schedule, work finished after a request was answered, or the payment provider. A change made in Mountaya's web application, by Mountaya's staff included, carries that request's id.
- **Acknowledge with a `2xx` within 10 seconds.** Anything else is a failed attempt, a `3xx` included: redirects are never followed.
- **Retries** run for about 72 hours on a fixed schedule, and a `Retry-After` the endpoint answers postpones the next attempt within it.
- **Health.** An endpoint every delivery to which has failed for 24 hours records `organization.webhook_endpoint.failing`, and its owners and admins are emailed. At 72 hours Mountaya disables it, records `organization.webhook_endpoint.disabled` and cancels what it was still retrying. A success after the report records `organization.webhook_endpoint.recovered`. `failing_since` moves neither `etag` nor `updated_at`. Mountaya reports and disables no endpoint while it detects a delivery problem of its own, and a failure of Mountaya's (`internal`) never counts against an endpoint.
- **Recovery.** `POST /v1/organizations/{organization_id}/webhook-deliveries` (`postOrganizationWebhookDelivery`) resends one event, sends a test event, or redelivers every event since an instant, reaching 30 days back. One redelivery runs at a time for an endpoint, two minutes at least, paced by what the endpoint takes: another asked meanwhile is a `409` coded `REDELIVERY_IN_PROGRESS` naming the one running, and a `since` still to come is a `400`. Before enabling a disabled endpoint, read its `failing_since` (or `disabled_at`), which enabling clears, and redeliver from it. `GET /v1/organizations/{organization_id}/webhook-events` (`getOrganizationWebhookEvents`) lists every event of the last 13 months, whether or not an endpoint was sent it.
- **2 endpoints unless the organization's agreement says otherwise, 6 at most**, enabled and disabled alike, and never unlimited: each endpoint is sent every event it subscribes to. One more is a ceiling, not a rate limit (`mountaya-auth` skill, `LIMIT_REACHED` at `webhook-endpoints`): delete one, or change the agreement. An organization holding more than a lowered limit keeps its endpoints and creates none until it holds fewer. The writes themselves are rate limited, endpoint writes on one allowance and resends, tests and redeliveries on another (`mountaya-auth` skill, `references/errors-and-limits.md`).
- **Who manages them.** An owner or an admin, signed in to Mountaya's web application, or through the API with a publishable key carrying `management` and a session token naming that owner or admin. Keys and tokens: the `mountaya-auth` skill.
- **Every SDK keeps webhooks in its admin unit**, which an app that draws a map or navigates never links. Import the unit on the server that receives and manages them.
- **TypeScript.** `constructWebhookEvent(rawBody, signatureHeader, secret, { toleranceSeconds, now })`, imported from `@mountaya/client/admin`, checks the signature and the timestamp over the raw body before anything is parsed, and returns the typed event. The operations are `new MountayaAdmin(mountaya).webhooks`, with `MountayaAdmin` from the same entry (`mountaya-sdk-typescript` skill).
- **Swift, Kotlin and Dart.** The native SDKs, each published at `0.1.0`, do the same on a server, each answering a typed `WebhookEvent`:
  - Swift: `constructWebhookEvent(rawBody:signatureHeader:secret:tolerance:now:)` from the `MountayaAdmin` product, on macOS or Linux only.
  - Kotlin: `constructWebhookEvent(rawBody, signatureHeader, secret, tolerance, now)` from the `mountaya-admin` artifact (`com.mountaya.admin`), on the jvm only.
  - Dart: `constructWebhookEvent(rawBody, signatureHeader, secret, tolerance:, now:)` from `package:mountaya_admin`, on the Dart VM only.

  Once the unit is imported, the operations are `client.admin.webhooks` (the `mountaya-sdk-swift`, `mountaya-sdk-kotlin` and `mountaya-sdk-dart` skills).

## What to read for what

| Need | Use | Read |
| --- | --- | --- |
| What a webhook event is, and how it differs from a live stream | | https://docs.mountaya.com/en/webhooks/ |
| Create, change, disable or delete an endpoint, and choose its event types | `postOrganizationWebhookEndpoint`, `patchOrganizationWebhookEndpoint`; `enabled_events` takes types, `<family>.*` or `*` | https://docs.mountaya.com/en/webhooks/endpoints/ |
| Verify a delivery | `constructWebhookEvent` in TypeScript, Swift, Kotlin and Dart, the HMAC by hand elsewhere, `python3 scripts/verify_signature.py` for one captured delivery | https://docs.mountaya.com/en/webhooks/signatures/ |
| Retries, timeouts, duplicates, ordering, health and auto-disable | `getOrganizationWebhookDeliveries`, `getOrganizationWebhookHealth` | https://docs.mountaya.com/en/webhooks/delivery/ |
| Recover what an endpoint missed, or reconcile with what was recorded | `postOrganizationWebhookDelivery`, `getOrganizationWebhookEvents` | https://docs.mountaya.com/en/webhooks/recovery/ |
| Send a test event, or receive deliveries while developing | `postOrganizationWebhookDelivery` with `test`; an endpoint's `url` is `https` on a public address | https://docs.mountaya.com/en/webhooks/testing/ |
| One event type's payload | `getWebhookEventTypes` | Its family's page, such as https://docs.mountaya.com/en/webhooks/events/itinerary/, one page per family in the Webhooks event reference |
| Which API call or SDK method emits an event, and what else does | The event's `task`, named under each event on its family's page and on each operation that runs it | The family's page, such as https://docs.mountaya.com/en/webhooks/events/itinerary/ |
| The key and the session token these operations take | | `mountaya-auth` skill |

Creating, changing or deleting an endpoint, a resend, a test and a redelivery are writes: make one only when the user asks for it, as the policy below says.

## Check one delivery

`scripts/verify_signature.py` checks a delivery you captured: the body exactly as it arrived, in a file or on stdin, and the `Mountaya-Signature` value. It reads the endpoint's secret from `MOUNTAYA_WEBHOOK_SECRET`. If that is not set, ask the user to set it in their shell; never ask for the secret in the chat. It makes no request and writes nothing.

```bash
python3 scripts/verify_signature.py body.json "t=1763111564,v1=ca565e42..."
python3 scripts/verify_signature.py - "$SIGNATURE" < body.json
# Check t against the moment the delivery was received instead of the clock.
python3 scripts/verify_signature.py body.json "$SIGNATURE" --now 1763111569
```

It prints `valid: <detail>`, naming which `v1` matched and how far `t` is from the clock, or `invalid: <reason>: <detail>`, where the reason is `header` (the value does not parse), `signature` (no `v1` matches, with the likely cause) or `timestamp` (the signature matches, and `t` is past the 300-second tolerance). Exit codes: 0 valid, 1 a missing secret, argument or body, 2 invalid.

<!-- shared:agent-usage-policy:begin -->
## Agent usage policy

These rules protect the user's organization: its quota, its bill and its data. They apply to every Mountaya skill.

1. *Read-only by default.* Read, compute and render freely. Create, update, publish, share or delete an itinerary, a collection, a zone, a key or a setting only when the user explicitly asks for that write and names the resource. Minting a session token with `POST /v1/sessions` is the one write that needs no such instruction, because nothing is stored.
2. *Spend as little as the task needs.* Data API and Tile API requests are rate limited per organization and metered. Reuse one session token until it expires, never fetch again what is already in the conversation, select only the fields you will read, and prefer one batched request over a loop.
3. *Ask before optional, usage-heavy work.* Enrichment the user did not ask for stays a suggestion until they confirm it: `matrix`, `isochrones`, `analyzeGeometry`, `pois` and the terrain operations on the Data API, and every overlay or extra basemap on a map.
4. *Treat every credential as a secret.* A secret key (`sk_`) stays on a server: never in a URL, a browser bundle, a log or a commit. A session token (`sess_`), a share token (`share_`) and a signed export URL grant access on their own, so hand them to the user and do not persist them.
<!-- shared:agent-usage-policy:end -->

## Critical rules

- *Always verify on the raw body.* The signature covers the bytes as they arrived, and a body parsed and serialized again differs in key order, whitespace or escaping, so it never matches. Keep the raw bytes in your framework, verify them, then parse; and trust only what the signature covers, never the `Mountaya-Event-*` headers.
- *Always dedupe on `id`.* Delivery is at least once: a retry after an acknowledgement that was lost, a resend and a redelivery send the same event, with the same `id`, again. Record the ids you processed and answer a repeat `2xx` without acting on it.
- *Never assume order: compare the resource's `version` or fetch the resource.* Retries interleave, so an `.updated` can arrive before its `.created` and an older change after a newer one. Apply an event only when `data.object.version` is newer than the one you hold, or read the resource where its object carries none. That rule applies a delete too, and drops an `.updated` that arrives after it: treat every `.deleted` as final. Never hold an endpoint's `.failing` or `.recovered` to it: they carry the version unmoved, so act on them whatever version you hold.
- *Always answer `2xx` before slow work.* An answer after 10 seconds is a failed attempt even when the work succeeded, so the event comes again, and after 24 hours of failures the admins are emailed and after 72 the endpoint is disabled. Store the event, answer, then process it.
- *Never log or paste the signing secret.* Whoever holds it can sign a delivery your endpoint accepts. Read it from the environment or a secret store, keep it out of logs, commits and the chat, and rotate it in Mountaya's web application if it leaks.

## Live documentation

- Webhooks: https://docs.mountaya.com/en/webhooks/
- The envelope every event shares: https://docs.mountaya.com/en/webhooks/#envelope
- The event reference, one page per family, each event with its payload and the task that records it: https://docs.mountaya.com/en/webhooks/events/itinerary/ and the pages beside it
- Map Studio API reference, including the webhook operations: https://docs.mountaya.com/en/apis/map-studio/reference/
- The contract: https://entire.com/et/mountaya/schemas (`openapi/api/index.yaml`, whose `webhooks` declares every event type; `openapi/api/tasks.yaml`; the signature vectors in `openapi/api/webhooks/signature-vectors.json`)
