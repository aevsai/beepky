// Optional integration: node --test apps/editor/src-tauri/tests/pi-editor.mjs (Pi on PATH).
// Exercise Pi's actual partial JSON parser and execution lifecycle, without credentials.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { createServer as socketServer } from "node:net";
import { text } from "node:stream/consumers";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

test("Pi previews an unfinished argument, cancels rejected calls and finalizes once", async (t) => {
  const id = randomUUID(),
    revision = randomUUID();
  const dir = `/tmp/markdown-editor-${id}`;
  await mkdir(dir, { mode: 0o700 });
  t.after(() => rm(dir, { recursive: true, force: true }));
  const received = [];
  let notify;
  const editor = socketServer({ allowHalfOpen: true }, (socket) => {
    let body = "";
    socket.setEncoding("utf8").on("data", (chunk) => (body += chunk));
    socket.on("end", () => {
      const request = JSON.parse(body);
      received.push(request);
      notify?.();
      socket.end(JSON.stringify({ revision, content: "Original" }));
    });
  });
  await promisify(editor.listen.bind(editor))(`${dir}/draft.sock`);
  t.after(() => editor.close());

  let turn = 0;
  const provider = createServer(async (req, res) => {
    await text(req);
    res.writeHead(200, { "Content-Type": "text/event-stream" });
    function send(delta, finish_reason = null) {
      res.write(
        `data: ${JSON.stringify({ id: "chatcmpl-test", object: "chat.completion.chunk", model: "test", choices: [{ index: 0, delta, finish_reason }] })}\n\n`,
      );
    }
    function call(name, args) {
      send({
        tool_calls: [
          {
            index: 0,
            ...(name && { id: `call${turn}`, type: "function" }),
            function: { name, arguments: args },
          },
        ],
      });
    }
    send({ role: "assistant" });
    turn++;
    if (turn === 1) call("current_document", "{}");
    else if (turn === 2 || turn === 3) {
      // Hold the closing quote until the editor has actually received the partial text.
      const partial = new Promise((resolve) => {
        notify = resolve;
      });
      call("stream_append", '{"content":"\\nFirst');
      await partial;
      // Missing revision must fail Pi validation, not finalize the preview.
      call(undefined, turn === 2 ? '"}' : ` line","revision":"${revision}"}`);
    } else send({ content: "Done" });
    send({}, turn < 4 ? "tool_calls" : "stop");
    res.end("data: [DONE]\n\n");
  });
  await promisify(provider.listen.bind(provider))(0, "127.0.0.1");
  t.after(() => provider.close());
  const fixture = {
    api: "openai-completions",
    baseUrl: `http://127.0.0.1:${provider.address().port}/v1`,
    apiKey: "local",
    models: [{ id: "test" }],
  };
  await writeFile(
    `${dir}/models.json`,
    JSON.stringify({ providers: { fixture } }),
  );
  const run = promisify(execFile)(
    "pi",
    [
      "--no-session",
      "--no-extensions",
      "--no-builtin-tools",
      "--provider",
      "fixture",
      "--model",
      "test",
      "-e",
      fileURLToPath(new URL("../pi-editor.ts", import.meta.url)),
      "--editor-location",
      id,
      "-p",
      "Protocol test",
    ],
    {
      timeout: 15000,
      cwd: dir,
      env: {
        PATH: process.env.PATH,
        HOME: dir,
        PI_CODING_AGENT_DIR: dir,
        PI_OFFLINE: "1",
        PI_SKIP_VERSION_CHECK: "1",
      },
    },
  );
  run.child.stdin.end();
  await run;
  const cancel = received.findIndex((r) => r.name === "cancel_preview");
  assert.ok(cancel > 1);
  assert.ok(received[1].preview);
  assert.equal(received[1].preview, received[cancel].preview);
  assert.equal(received[cancel + 1].args.content, "\nFirst");
  assert.ok(received[cancel + 1].preview);
  assert.deepEqual(
    received.filter((r) => !r.preview),
    [
      { name: "current_document", args: {} },
      { name: "append_document", args: { revision, content: "\nFirst line" } },
    ],
  );
});
