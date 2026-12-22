# Mobile draft sharing

The mobile editor opens an outbound WebSocket to a Cloudflare Worker. One Durable Object handles one sharing session. The assistant uses Streamable HTTP MCP with OAuth authorization code + PKCE (S256) and dynamic client registration. No local listener, desktop app or model API key is required. This is not a voice client and does not add custom tool support to ChatGPT Voice.

## Pair a document

1. Open a page in Beepky on iPhone or iPad. Choose **⋯ → Connect assistant…**. Select **Read only** (default), **Suggest edits** or **Edit live**, then **Get pairing code**.
2. Add the displayed `/mcp` URL to your assistant as a remote MCP server with OAuth. Check the callback host on the Beepky authorization page. Enter the one-time code there and choose **Continue**. Never paste it into chat.
3. Return to Beepky within five minutes of generating the code. Check the page, callback host and permission before tapping **Approve sharing**. Choose **Deny** for unexpected requests. OAuth alone allows tool discovery, not draft access. Beepky prompts only after the client redeems the code with PKCE. The host identifies the callback destination, not the user, model or app behind it.
4. Ask the assistant to call `current_document` before editing. **⋯ → Assistant activity…** shows the last 50 successful calls on this page (local time, callback host and tool name only). Switching pages clears the list. **Disconnect** ends draft access even with a valid token. Tokens cannot refresh. Pair again for each session; if your client caches authorization, disconnect it there too before reconnecting.

`current_document` reads the draft or pending proposal, including unsaved edits. `get_selection` reads only selected editor text. No folder, unrelated page, clipboard or disk access is exposed. With write access, pass the latest revision to `edit_document` (one literal, unique match), `append_document`, `write_document`, `create_document` or `add_comment` (one unique `quote` and a `comment`). Use each returned revision for the next call. Reread after a conflict or timeout. No queued or automatic retries.

Suggestions use Beepky’s review, diff, accept and discard controls. Live edits replace the current in-memory draft immediately and reset its undo history. New pages always require review and accepting one ends sharing. Comments stay with the page for this session; tap a quote to find it. Comments are not included in exported files. Use **Save copy** for changes you want to keep.

Active sharing ends on switching or closing the page, backgrounding Beepky, disconnect, connection loss, or after an hour. iOS may suspend networking while you switch apps. A proposal already received remains available for review. The relay can see content in transit (TLS on each connection, not end-to-end encryption). It does not write documents or tool payloads to storage. Cloudflare KV holds OAuth state, and the Durable Object holds connection metadata and an expiration alarm. The assistant provider may retain content. Don't enable request-body logging or record pairing codes.

## Local development

From the repository root with dependencies installed, run in separate terminals:

```sh
pnpm --filter @beepky/relay dev
VITE_LOCAL_MCP=1 pnpm dev:editor:ios
```

Use the iOS simulator on the same Mac, or run the frontend with `TAURI_ENV_PLATFORM=ios VITE_LOCAL_MCP=1 pnpm --filter @beepky/editor exec vite` and type a disposable draft (no native Files picker in a browser). Use `http://127.0.0.1:18787/mcp` from a local OAuth-capable client. The loopback option is dev-only. Stop the local Worker before `pnpm --filter @beepky/relay test`, which starts its own local instance on port 18787. `pnpm verify:editor` includes the mobile permission and revision tests.

## Callback policy and limits

`CALLBACKS` in `wrangler.jsonc` allows only exact HTTPS redirect URIs, checked at registration, consent and code exchange. The example uses [ChatGPT’s stable callback](https://developers.openai.com/apps-sdk/build/auth/). Verify the URI in the intended client's settings before deployment. If it differs, or to enable another provider, add only the exact trusted URI. Do not allow arbitrary origins, wildcards or open redirects. Only the local development origin also accepts HTTP loopback callbacks on explicit ports. A local callback does not verify the app’s identity.

Per IP and Cloudflare location, the Worker allows 5 registrations, 120 MCP requests and 30 requests each to `/token`, `/authorize` and `/device` per minute. Shared egress IPs can hit these limits. They are approximate abuse controls, not spending caps. Confirm the account is on Workers Free if you require zero overage charges. Monitor KV writes (including client registrations), CPU and Durable Object usage. Exhausting free limits can interrupt service; a local dry run cannot establish production capacity.

## Deployment

`apps/relay/wrangler.jsonc` targets `mcp.beepky.app`, separately from the website. Use an authorized Cloudflare account with the domain, Workers, Durable Objects and KV available. Review the route, rate limit, log settings and costs first. The `OAUTH_KV` binding uses Wrangler provisioning; keep it private to the relay. To self-host on a different domain, update the route and `ORIGIN`, the mobile endpoint in `MobileShare.tsx` and the iOS CSP in `tauri.ios.conf.json`, then rebuild the app.

```sh
pnpm --filter @beepky/relay exec wrangler deploy --dry-run
# Only after approval to publish the dedicated service:
pnpm --filter @beepky/relay exec wrangler deploy
```

Check that an unauthenticated POST to `/mcp` returns 401 with `WWW-Authenticate` pointing at protected resource metadata. Pair with a disposable draft, verify that reads fail before device approval, verify read-only access after approval, then disconnect and confirm subsequent calls cannot read the draft. Production builds use `https://mcp.beepky.app/mcp` and `wss://mcp.beepky.app/device` only.
