# Organization safety rules

Read this before explaining a refused tile, an overlay that will not load, or an embed that shows less than its URL asks for. This file is the single home of the safety rules for every Mountaya skill: the `mountaya-map-publishing` skill points here.

Rules and their starting values are a snapshot of contract `v0.7.0` taken 2026-10 (schema `EmbeddedStudioSafetyRules`). Verify against https://docs.mountaya.com/en/api-reference/map-studio/ before quoting a default.

## Contents

1. [What a safety rule is](#what-a-safety-rule-is)
2. [The rules](#the-rules)
3. [Allowed domains](#allowed-domains)
4. [Rules versus default props](#rules-versus-default-props)
5. [Who is held to them](#who-is-held-to-them)
6. [Traps to avoid](#traps-to-avoid)

## What a safety rule is

Safety rules are the organization's own ceilings: limits a visitor of a map can never exceed, whatever a URL parameter, a `postMessage` or a default asks for. An owner or an admin sets them in the organization settings (`PATCH /v1/organizations/{organization_id}/settings`, under `safety_rules`), except three that the organization's agreement fixes and Mountaya sets: `with_overlays` and `with_overlays_control` always, and `domains` when the agreement grants the organization's products. A settings write that changes any of them answers `403` naming that field, and changes nothing. All but one are enforced server-side on every publishable-key request.

## The rules

| Rule | Type | Effect | A new organization starts at |
| --- | --- | --- | --- |
| `require_session_token` | boolean | When true, the Map Publishing iframe, the Map Studio API's `publishing` reads and every Tile API request must carry a session token, or answer `401`: it is not limited to the iframe. Every other publishable-key request needs one whatever it says | `false` |
| `domains` | string[] | The pages allowed to call the API from a browser, and the sites allowed to frame the Map Publishing iframe, matched against `Origin`, then `Referer`, ignoring letter case and a leading `www.`. A page outside the list answers `403`. **On the API an empty list allows every origin; the iframe is framed only by a listed site, so an empty list frames it nowhere.** A request naming no page is not checked: one with neither header, as a server sends, or one a `no-referrer` page sends without `Origin`, such as a tile. No access control on the key. At most 30 entries, each `host[:port]` | Empty, or the organization's own site when a website was given at creation |
| `boundaries` | `{ name, bbox }[]` | Named regions outside which tiles are refused with `400`. **An empty list means no restriction.** Tiles of a single authorized itinerary skip this check | Empty |
| `zoom_min`, `zoom_max` | integer, 0 to 22 | Tiles outside the range answer `400` naming `z` | `8` and `18` |
| `with_overlays` | string[] | The overlay slugs a key may draw. An unlisted overlay answers `403`. **An empty list refuses every overlay.** An entry `"*"` allows all of them | Empty: every overlay refused |
| `with_overlays_control` | boolean | When false, a weather or snow overlay tile asked for an instant more than 15 minutes from now answers `403`, so a visitor sees the present state only | Read it from the organization's settings |
| `with_collection_itineraries` | boolean | When false, a collection's itinerary layer is withheld. No error | Read it from the organization's settings |
| `with_collection_zones` | boolean | When false, a collection's zone layer is withheld. No error | Read it from the organization's settings |
| `with_profile_analysis` | boolean | When false, `surface_info`, `way_type_info` and `trail_difficulty_info` are null in the itinerary payload served to embeds. Slope, speed and durations are still served | Read it from the organization's settings |
| `with_profile_elevation` | boolean | When false, the embed forces the elevation chart off. Applied by the embed surface, not by the API | Read it from the organization's settings |

`boundaries` reads an empty list as "allow everything", and so does `domains` on the API. `with_overlays` reads an empty list as "allow nothing", and so does `domains` for framing the Map Publishing iframe. The overlay asymmetry is deliberate: the overlay allowlist is the secure default.

## Allowed domains

An entry of `domains` is `host[:port]`: a host name, `localhost`, an IPv4 address or an IPv6 address in brackets, optionally followed by a port, such as `guides.example.com` or `localhost:3000`. A host name is letters, digits, hyphens and underscores in dot-separated labels. A settings write carrying anything else answers `400` naming the entry: a scheme (`https://`), a path, a query, a wildcard (`*.example.com`) or `null`. A subdomain is not covered by its parent, so list each host that embeds.

The list answers two questions:

| Question | An empty list | A listed entry |
| --- | --- | --- |
| May a page call the API with the organization's publishable key? | Yes, every page | Only the listed pages, and Mountaya's own domain |
| May a site frame the Map Publishing iframe? | No site but Mountaya's own | The listed sites, and Mountaya's own domain |

A host with an underscore and an IPv6 address are accepted on the API but cannot frame the iframe: no browser accepts either in the `frame-ancestors` policy that names the sites allowed to frame a page. Embed from a host name without an underscore.

The list holds as many entries as the organization's agreement allows: 1 unless the agreement says otherwise, which may name any count or no limit. A settings write that would leave more entries than that, and more than the list holds, answers `429` coded `LIMIT_REACHED` at `allowed-domains` and changes nothing: remove an entry first, or ask Mountaya to raise the limit. A list over a lowered limit is kept, and its entries may still be edited or removed. Whatever the agreement allows, one list holds 100 entries at most.

## Rules versus default props

The organization also holds **default props** (`EmbeddedStudioDefaultProps`): starting values for an embed, which a URL parameter may override. Rules are limits; defaults are proposals.

| | Default props | Safety rules |
| --- | --- | --- |
| Meaning | What an embed shows when the URL says nothing | What an embed is allowed to show at most |
| Overridable per embed | Yes, by URL parameter or `postMessage` | No |
| Empty `with_overlays` | Offer the whole catalog | Refuse every overlay |

Six keys exist in both objects: `with_overlays`, `with_overlays_control`, `with_collection_itineraries`, `with_collection_zones`, `with_profile_analysis`, `with_profile_elevation`. Where both are set, the rule wins: a rule set to `false` forces the matching default off.

## Who is held to them

| Caller | Held to |
| --- | --- |
| A publishable key, with or without a session token | Every rule |
| A share token | The overlay allowlist and the overlay time control, as the organization's embed is. Neither the zoom bounds nor the boundaries: the resource it may reach is already fixed by the token |

A specification served to a publishable key already reflects the zoom bounds and the collection toggles, so a map that follows the specification asks only for what the rules serve.

## Traps to avoid

- Assuming an empty `domains` list locks the API down. It lets every page call the API with the key: list the sites to restrict it.
- Assuming an empty `domains` list lets the Map Publishing iframe load anywhere. It frames the iframe on no site but Mountaya's own: list each site that embeds it.
- Writing a `domains` entry as a URL (`https://maps.example.com/`) or a wildcard (`*.example.com`). The write answers `400`: send the host, and a port where the site uses one.
- Retrying a settings write answered `429` coded `LIMIT_REACHED` at `allowed-domains`. No wait lifts it: remove an entry, or have the agreement raise the limit.
- Hunting for a scope problem when overlays answer `403`. Check `with_overlays` first: it is empty until Mountaya lists slugs or `"*"` as the agreement states.
- Expecting an error when a collection layer is switched off. The layer is withheld and the response is still a success.
- Trying to raise a rule from a URL parameter or a `postMessage`. Only an owner or an admin can change one, in the organization settings, and not even they can change `with_overlays`, `with_overlays_control`, or `domains` on an organization billed by agreement: Mountaya sets those under the agreement.
- Turning on `require_session_token` for an embed and forgetting that a server-to-server integration using the same key must now send a token too.
- Setting `zoom_min` above `zoom_max`. It is refused with a `400`.
- Changing an organization's safety rules on the user's behalf without being asked. It is a write to the organization's settings and needs the `management` scope.
