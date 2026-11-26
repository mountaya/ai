# Returning results and reading errors

Read this before handing a geometry to the user and before handling a failed query. The error vocabulary shared by every Mountaya surface, the 402 codes and the rate limits are in the `mountaya-auth` skill (`references/errors-and-limits.md`, or https://docs.mountaya.com/en/apis/conventions/errors/). This file holds only what is specific to the Data API.

## Contents

1. [Returning a geometry](#returning-a-geometry)
2. [Reading a response](#reading-a-response)
3. [Refusals before any field runs](#refusals-before-any-field-runs)
4. [Refusals by the GraphQL protocol](#refusals-by-the-graphql-protocol)
5. [Traps to avoid](#traps-to-avoid)

## Returning a geometry

`geometry` on a route, an isochrone or an itinerary segment is a GeoJSON geometry object. `GeoJSON` is an opaque scalar: select it whole, with no sub-selection. Route geometries carry `[longitude, latitude, elevation]`.

When a query returns a geometry, offer the user a file. Building one costs no further request:

- **GeoJSON.** Wrap the geometry in a feature: `{ "type": "Feature", "geometry": <geometry>, "properties": {} }`.
- **GPX.** Write one `<trkpt>` per coordinate. GPX puts latitude first, the reverse of the API's order:

```xml
<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="Mountaya Data API">
  <trk>
    <trkseg>
      <trkpt lat="45.9231" lon="6.8712"><ele>1035</ele></trkpt>
      <trkpt lat="45.9822" lon="6.9271"><ele>1252</ele></trkpt>
    </trkseg>
  </trk>
</gpx>
```

For an itinerary that is already saved, use `exportItinerary` instead: it produces GPX, KML, KMZ, GeoJSON, CSV, FIT and TCX from the stored itinerary.

After returning a geometry, list `analyzeGeometry`, `pois`, `matrix`, `isochrones` and the terrain queries as follow-ups the user can ask for. Do not run them unprompted.

## Reading a response

A query that reaches its fields answers `200 OK` whatever happens next, unless it is still running when its 30-second budget runs out: that is a `504` coded `GATEWAY_TIMEOUT`, with no data, whatever had resolved, and its root fields count toward no allowance and no invoice.

```json
{
  "data": null,
  "errors": [
    {
      "message": "Coordinates must be a [longitude, latitude] pair",
      "path": ["directions"],
      "extensions": { "code": "VALIDATION_FAILED", "path": ["input", "waypoints", 0] }
    }
  ]
}
```

- `extensions.code` is a member of the schema's `ErrorCode` enum, and only the protocol refusals below carry a code outside it. Branch on it, never on `message`, which is localized by `Accept-Language`.
- Only `directions` relays the routing engine: waypoints within the 100 km bound that the engine still measures past it are `VALIDATION_FAILED` at `["input"]`, and its message is the engine's own, in English whatever `Accept-Language` asks for. Read it, but branch on the code. Any other failure of the routing engine (`matrix`, `isochrones`, the rest of `directions`) or of the geocoder (`geocode`, `reverseGeocode`, `pois`), a refusal included, is `INTERNAL_ERROR`: never the caller's to fix, so retry it rather than change the request.
- `extensions.path` names the input field on every `VALIDATION_FAILED` entry, prefixed `["input", ...]`, or `["input"]` alone when the refusal is about the input as a whole.
- `path` is the GraphQL response path: which field of your query failed.
- One entry is emitted per refused field within a validation stage. A later stage runs only once the earlier ones pass.
- A partial result carries both `data` and `errors`. `search` goes further and reports a failed target inside its own result, in `errors { target code message }`, with the response itself succeeding, as long as one enabled target succeeds. When every enabled target fails, a single one included, the field fails as a whole: no result and one error, the first target's refusal where every target refused with a `4xx` and `INTERNAL_ERROR` otherwise, counted toward no allowance and no invoice.
- Every 402 is `PAYMENT_REQUIRED`: the organization does not hold the Data API, or, billed by card, has no payment method on file. Only the message tells them apart.
- `NOT_FOUND` covers both an id that does not exist and one the key may not read.
- A `PAYLOAD_TOO_LARGE` entry in a `200`, at `["input"]`, is not an oversized body: `itinerary` and `exportItinerary` refuse an itinerary of more than 500,000 positions with it, and the rest of the request runs. Sending the request again does not help, and neither does a smaller selection.

## Refusals before any field runs

These carry the HTTP status their code names.

| Status | Code | Cause |
| --- | --- | --- |
| 400 | `BAD_REQUEST` | A body not sent as `application/json`, or one that does not decode as a JSON object: a member named twice and text that is not valid UTF-8 (a lone surrogate escape included) among it |
| 401 | `UNAUTHORIZED` | No publishable key, a secret key sent in its place, an unknown or revoked key, a key of a cancelled organization, or a session token that is absent, malformed, expired or minted for another key |
| 402 | `PAYMENT_REQUIRED` | The organization does not hold the Data API, which its first card or its agreement switches on, or it is billed by card and has no payment method on file |
| 403 | `FORBIDDEN` | The key lacks the `data` scope, or the calling page is not among the organization's allowed domains |
| 405 | `METHOD_NOT_ALLOWED` | Any method but POST. Answered before the credential is read |
| 413 | `PAYLOAD_TOO_LARGE` | A body over 32 MiB. The same code as a field entry in a `200` is an itinerary over 500,000 positions, above |
| 429 | `TOO_MANY_REQUESTS` | The organization's per-minute limit is spent, or its monthly allowance is. Either way the answer carries `Retry-After`: at most 60 seconds for the minute, the seconds until the organization's next billing period begins for the allowance |
| 504 | `GATEWAY_TIMEOUT` | The request was still running when its 30-second budget ran out. No data comes back. `@mountaya/client` waits 35 seconds before it gives up on an attempt |

Several of these at once are answered in a fixed order, the first check failed alone: `405`, the key's `401`, the calling page's `403`, the session token's `401`, the product's `402`, the scope's `403`, the payment method's `402`, `429`, `413`, `400`. Every `401` carries the same message and a `WWW-Authenticate` header, so the order, not the text, tells the causes apart. The `mountaya-auth` skill, `references/errors-and-limits.md`, explains it.

Every answer, a `200` and a refusal alike, carries `X-Request-Id`, and every answer the limits weighed, a `200`, a `429` and a refusal made after the limits, carries the `RateLimit-Policy` and `RateLimit` fields, a `"minute"` policy counted in requests and, unless the agreement leaves the allowance unlimited, a `"month"` policy counted in root fields answered without an error. The `mountaya-auth` skill reads them.

A `401` on a script that worked minutes earlier is an expired session token: run `python3 ../mountaya-auth/scripts/session.py --no-cache` or simply re-run the query, since the cache drops a token one minute before it expires.

## Refusals by the GraphQL protocol

A few codes sit outside `ErrorCode`, because the protocol answers before the API does.

| Code | Status | Cause |
| --- | --- | --- |
| `GRAPHQL_PARSE_FAILED` | 422 | The document does not parse |
| `GRAPHQL_VALIDATION_FAILED` | 422 | The document does not validate against the schema: an unknown field, a wrong enum value, a missing required argument |
| `DEPTH_LIMIT_EXCEEDED` | 200, with `data: null` | The operation's selections nest deeper than 15 levels, checked before the complexity ceiling. No query of this schema needs that depth with its full selection |
| `COMPLEXITY_LIMIT_EXCEEDED` | 200, with `data: null` | The operation is over the complexity ceiling of 500. In practice, more than four root fields. Split the batch |
| `PERSISTED_QUERY_NOT_FOUND` | 200 | A request carried only the hash of a document the API does not hold. Send it again with the document. `@mountaya/client` does this for you |

A 422 means the query text is wrong, not the argument values. Run `python3 scripts/introspect.py` and compare field names.

## Traps to avoid

- Branching on the HTTP status alone. Validation failures are `200`.
- Reporting a failure without its `X-Request-Id`. The scripts log it on stderr for every answer.
- Reading the offending argument from `errors[].path`.
- Sub-selecting into `geometry`.
- Writing GPX with `lon` before `lat`, or dropping the elevation the geometry already carries.
- Retrying a `VALIDATION_FAILED` or a 422 unchanged.
- Reading a `search` that errors as "nothing matched". It errors only when every enabled target failed: narrow the input, or retry once on `INTERNAL_ERROR`.
- Telling a user their agreement lacks the Data API on a 402 without reading the message: a missing payment method answers the same code here.
- Building a GPX by hand for a saved itinerary when `exportItinerary` exists.
