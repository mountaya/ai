# Connecting a client and fixing a connection

Read this before writing an MCP client configuration for Mountaya, or when a connector fails. Client setup screens and file locations belong to each client and change with its releases: verify against https://docs.mountaya.com/en/tools/mcp/ and the client's own documentation.

## Contents

1. [OAuth: an assistant a person signs into](#oauth-an-assistant-a-person-signs-into)
2. [How OAuth access is scoped](#how-oauth-access-is-scoped)
3. [Key pair: a client you configure yourself](#key-pair-a-client-you-configure-yourself)
4. [Reading a 401](#reading-a-401)
5. [When a working connector stops working](#when-a-working-connector-stops-working)
6. [Traps to avoid](#traps-to-avoid)

## OAuth: an assistant a person signs into

There is no app to register and no key to paste. The client discovers Mountaya's OAuth server from the connector URL and registers itself with Dynamic Client Registration.

1. Add an MCP server in the assistant's connector settings and paste `https://mcp.mountaya.com/`.
2. Sign in with a Mountaya account. This proves who the user is. It does not yet decide what the assistant can read.
3. On the consent screen, read where authorizing sends you: the screen names the client's redirect host, and marks the client as unverified unless Mountaya has vouched for it, which a client that registered itself never is. Its name is only what it says about itself.
4. Pick the **publishable key** the assistant should use. Keys are grouped by organization and shown by name, never by raw value. An owner or an admin can create one inline, with the `mcp` scope.
5. Authorize. The browser returns to the assistant, which stores the connection.

| Client | Where the URL goes |
| --- | --- |
| Claude.ai | Settings, then Connectors, then a custom connector |
| Claude Desktop | Its connector settings, as a custom connector |
| ChatGPT | Enable Developer Mode in Settings, then add a connector |
| Cursor | `~/.cursor/mcp.json` or a project `.cursor/mcp.json`, under `mcpServers` |
| VS Code | `.vscode/mcp.json`, under `servers`, with `"type": "http"` |
| Any other client | Anything that supports a remote HTTP MCP server with OAuth |

<!-- mcp-config:cursor:begin -->
```json
{
  "mcpServers": {
    "mountaya": {
      "url": "https://mcp.mountaya.com/"
    }
  }
}
```
<!-- mcp-config:cursor:end -->

<!-- mcp-config:vscode:begin -->
```json
{
  "servers": {
    "mountaya": {
      "type": "http",
      "url": "https://mcp.mountaya.com/"
    }
  }
}
```
<!-- mcp-config:vscode:end -->

The first block is Cursor's file, the second VS Code's. Both open the OAuth flow on first use.

## How OAuth access is scoped

- **One publishable key, bound by id.** The assistant acts with the key chosen at consent and nothing wider. It never sees a secret key.
- **One organization.** A key belongs to one organization, so the assistant reads that organization's data only. To work with another, connect again and pick a key there.
- **Metered to that organization**, under its Data API rate limit.
- **Read-only.**
- **Three OAuth scopes, whatever the client asked for.** A consent grants `mcp`, `openid` and `offline_access` and nothing else: a token for this server, the user's identity and a refresh token.

## Key pair: a client you configure yourself

The client sends both keys on every request. The server validates the pair, mints or reuses a Data API session token, and proxies the call.

| Header | Value | Purpose |
| --- | --- | --- |
| `X-API-Key` | `pk_your_publishable_key` | Identifies the organization. Must carry the `mcp` scope |
| `X-Secret-Key` | `sk_your_secret_key` | Lets the server mint a short-lived session token |

Create the keys in the app at https://app.mountaya.com/organizations, under the organization's API keys tab.

Claude Code:

<!-- mcp-config:claude-code:begin -->
```bash
claude mcp add --transport http mountaya https://mcp.mountaya.com/ \
  --header "X-API-Key: pk_your_publishable_key" \
  --header "X-Secret-Key: sk_your_secret_key"
```
<!-- mcp-config:claude-code:end -->

VS Code, in `.vscode/mcp.json`:

<!-- mcp-config:vscode-key-pair:begin -->
```json
{
  "servers": {
    "mountaya": {
      "type": "http",
      "url": "https://mcp.mountaya.com/",
      "headers": {
        "X-API-Key": "pk_your_publishable_key",
        "X-Secret-Key": "sk_your_secret_key"
      }
    }
  }
}
```
<!-- mcp-config:vscode-key-pair:end -->

Cursor takes the same `url` and `headers` in `~/.cursor/mcp.json`, under `mcpServers`, and infers the transport from the URL. Any other client takes the same three values: the Streamable HTTP transport, the URL and the two headers.

Keep the configuration file out of source control when it holds a secret key, or reference the keys from environment variables where the client supports it.

## Reading a 401

| What comes back | Meaning |
| --- | --- |
| `401` with a JSON-RPC error, code `-32001`, whose message is the one sentence every `401` carries, and `WWW-Authenticate: ApiKey realm="mountaya"` | At least one of the two headers was sent and the pair did not validate: one is missing or malformed. Neither the message nor the header says which one was wrong |
| `401` with a `Bearer` `WWW-Authenticate` challenge pointing at the protected-resource metadata, and no JSON-RPC envelope | Neither header was sent, so the request was read as an OAuth request with no token. The client dropped the headers, or it is an OAuth client that must sign in again |

A pair the server accepts in shape but Mountaya refuses comes back as a tool error, not a `401`: the server mints the session when a tool is called, and relays the refusal with the Data API's envelope and its code.

| Tool error code | Meaning |
| --- | --- |
| `UNAUTHORIZED` | The publishable key or the secret key is unknown or revoked, as on the Data API |
| `FORBIDDEN` | The two keys belong to different organizations: both must belong to one. Or the publishable key lacks the `mcp` scope: enable `mcp` on the key. The message says which |
| `PAYMENT_REQUIRED` | The organization does not hold the Data API. It is asked before the scope, so a key lacking `mcp` in such an organization gets this code, not `FORBIDDEN` |

## When a working connector stops working

An OAuth connection is bound to the publishable key chosen at consent. It fails once:

- that key is revoked,
- that key loses the `mcp` scope, or the organization no longer holds the Data API,
- the organization is deactivated,
- the user is removed from the organization.

A token refresh keeps the old binding and keeps failing. Remove the connector, add the URL again, and pick a key that still works, in an organization the user is an active member of.

A `429 Too Many Requests` with `Retry-After` is not one of these. The server answers it, never `401` with `invalid_token`, when the exchange of the connector's token is rate limited, and the connection still holds: wait the seconds `Retry-After` names and send the request again, without reconnecting.

A `503 Service Unavailable` with `Retry-After` is not one of these either. The server answers it, never `401` with `invalid_token`, when it could not check the connector's token for a moment, and the connection still holds: wait the seconds `Retry-After` names and send the request again, without reconnecting.

A connector added before the consent screen named its redirect host and granted only `mcp`, `openid` and `offline_access` was registered under the earlier rules, and the server refuses its tokens. It needs the same remove and add, once.

ChatGPT can also drop a connection after a long idle period: remove and re-add the connector.

## Traps to avoid

- Adding a path to the connector URL. Use the bare root with its trailing slash.
- Enabling `data` on the key and expecting the connector to work.
- Pasting a secret key into a hosted assistant. Use OAuth there.
- Committing `.cursor/mcp.json` or `.vscode/mcp.json` with a secret key in it.
- Debugging the keys when the `401` carries a `Bearer` challenge. The headers did not arrive; a missing or malformed key is challenged `ApiKey` instead.
- Reading a `FORBIDDEN` tool error in key-pair mode as a missing `mcp` scope without reading its message. Keys of two organizations get the same code.
- Waiting for a token refresh to repair a connection whose key was revoked, or one added before the consent screen named its redirect host.
- Authorizing an unverified client without reading its redirect host.
- Assuming the CLI and OAuth situation described in the skill is still current. It is dated July 2026.
