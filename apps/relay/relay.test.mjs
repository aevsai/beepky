import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { once } from "node:events";
import { unstable_dev } from "wrangler";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

const origin = "http://127.0.0.1:18787";
const resource = origin + "/mcp";
const loopback = "http://127.0.0.1:41234/callback";
function register(redirect_uris, client_name = "Fake trusted assistant") {
  return fetch(origin + "/register", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      client_name,
      redirect_uris,
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      token_endpoint_auth_method: "none",
    }),
  });
}
async function grant(pair, client_id, redirect_uri) {
  const code_verifier = randomBytes(32).toString("base64url");
  const code_challenge = createHash("sha256")
    .update(code_verifier)
    .digest("base64url");
  const query = new URLSearchParams({
    response_type: "code",
    client_id,
    redirect_uri,
    resource,
    scope: "draft",
    code_challenge,
    code_challenge_method: "S256",
    state: "test",
  });
  const page = await fetch(origin + "/authorize?" + query);
  const html = await page.text();
  assert.equal(page.status, 200, html);
  assert.doesNotMatch(html, /Fake trusted assistant|T3 Code/);
  assert.ok(html.includes(new URL(redirect_uri).host));
  const handle = html.match(/name="handle" value="([^"]+)"/)[1];
  const approval = await fetch(origin + "/authorize", {
    method: "POST",
    redirect: "manual",
    headers: {
      Origin: origin,
      Cookie: page.headers.get("set-cookie").split(";")[0],
    },
    body: new URLSearchParams({ handle, pair, decision: "approve" }),
  });
  if (approval.status === 400) return null;
  assert.equal(approval.status, 303, await approval.text());
  const code = new URL(approval.headers.get("location")).searchParams.get(
    "code",
  );
  const token = await fetch(origin + "/token", {
    method: "POST",
    body: new URLSearchParams({
      grant_type: "authorization_code",
      code,
      code_verifier,
      client_id,
      redirect_uri,
      resource,
    }),
  });
  const data = await token.json();
  assert.ok(data.access_token, "Expected an access token");
  assert.equal(data.refresh_token, undefined);
  return data.access_token;
}

test(
  "OAuth pairs one device once, scopes tools and drops access on disconnect",
  { timeout: 35000 },
  async (t) => {
    const worker = await unstable_dev("worker.mjs", {
      persist: false,
      port: 18787,
      ip: "127.0.0.1",
      vars: { ORIGIN: origin },
      experimental: { disableExperimentalWarning: true },
    });
    t.after(() => worker.stop());
    const challenge = await fetch(resource, { method: "POST" });
    assert.equal(challenge.status, 401);
    assert.match(
      challenge.headers.get("www-authenticate"),
      /resource_metadata/,
    );
    const blocked = await fetch(resource, {
      method: "POST",
      headers: { Origin: "https://untrusted.example" },
    });
    assert.equal(blocked.status, 403);
    for (const url of [
      "http://localhost.example/callback",
      "https://user@assistant.example/callback",
      "https://assistant.example/callback#fragment",
    ]) {
      assert.equal((await register([url])).status, 400);
    }
    const hosted = "https://assistant.example/callback";
    const registration = await register([
      hosted,
      "https://chatgpt.com/connector_platform_oauth_redirect",
    ]);
    assert.equal(registration.status, 201);
    const web = await registration.json();
    const local = await register([loopback], "T3 Code");
    assert.equal(local.status, 201);
    const desktop = await local.json();
    for (const [client, redirect_uri] of [
      [web, hosted + "?redirect=other"],
      [web, loopback],
      [desktop, loopback + "/other"],
    ]) {
      const query = new URLSearchParams({
        client_id: client.client_id,
        redirect_uri,
        response_type: "code",
        code_challenge_method: "S256",
        code_challenge: "a".repeat(43),
        resource,
        scope: "draft",
      });
      const rejected = await fetch(origin + "/authorize?" + query, {
        redirect: "manual",
      });
      assert.equal(rejected.status, 400);
      assert.equal(rejected.headers.get("location"), null);
    }
    const sessions = [];
    for (const mode of ["denied", "read", "suggest", "live"]) {
      const socket = new WebSocket(
        origin.replace("http", "ws") +
          "/device?mode=" +
          (mode === "denied" ? "live" : mode),
      );
      t.after(() => socket.close());
      const [{ data }] = await once(socket, "message");
      const { pair } = JSON.parse(data);
      const paired = once(socket, "message");
      const { client_id } = mode === "live" ? web : desktop;
      const redirect_uri =
        mode === "live"
          ? hosted
          : mode === "suggest"
            ? "http://127.0.0.1:49876/callback"
            : loopback;
      const access = await grant(pair, client_id, redirect_uri);
      assert.ok(access);
      assert.deepEqual(JSON.parse((await paired)[0].data), {
        request: new URL(redirect_uri).host,
      });
      assert.equal(await grant(pair, client_id, redirect_uri), null);
      let calls = 0;
      socket.onmessage = (event) => {
        calls++;
        const { token, name } = JSON.parse(event.data);
        socket.send(
          JSON.stringify({ token, data: { content: mode + ": " + name } }),
        );
      };
      const client = new Client({ name: "test", version: "1" });
      t.after(() => client.close());
      await client.connect(
        new StreamableHTTPClientTransport(new URL(resource), {
          requestInit: { headers: { Authorization: "Bearer " + access } },
        }),
      );
      const { tools } = await client.listTools();
      assert.equal(tools.length, mode === "read" ? 2 : 7);
      const read = () =>
        client.callTool({ name: "current_document", arguments: {} });
      assert.equal((await read()).isError, true);
      assert.equal(calls, 0);
      if (mode === "denied") {
        const closed = once(socket, "close");
        socket.close();
        await closed;
        assert.equal((await read()).isError, true);
        continue;
      }
      socket.send("approve");
      sessions.push({ read, mode, socket });
      for (const other of sessions) {
        assert.equal(
          JSON.parse((await other.read()).content[0].text).content,
          other.mode + ": current_document",
        );
      }
      const write = await client.callTool({
        name: "write_document",
        arguments: { revision: "current", content: "Updated" },
      });
      if (mode === "read") assert.equal(write.isError, true);
      else
        assert.equal(
          JSON.parse(write.content[0].text).content,
          mode + ": write_document",
        );
    }
    for (const { socket, read } of sessions) {
      const closed = once(socket, "close");
      socket.close();
      await closed;
      assert.equal((await read()).isError, true);
    }
    // A minute boundary can reset the local limiter during this test.
    let status;
    for (let i = 0; i < 6 && status !== 429; i++) {
      status = (await register([loopback])).status;
    }
    assert.equal(status, 429);
  },
);
