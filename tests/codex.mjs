// Optional integration test. The real CLI talks only to a synthetic model on loopback.
import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AgentRuntime, binary } from "../src/agents.ts";

globalThis.require = createRequire(import.meta.url);
const executable = binary("codex");
assert(executable, "Install Codex CLI before running the optional integration test.");
const root = mkdtempSync(join(tmpdir(), "arcanote-codex-test-"));
const runtime = new AgentRuntime();
let calls = 0;
const server = createServer(async (req, res) => {
  if (req.url !== "/v1/responses") return res.writeHead(404).end();
  let body = "";
  for await (const chunk of req) body += chunk;
  if (!body.includes("synthetic request")) return res.writeHead(400).end();
  const n = ++calls;
  const text = "response " + n;
  const item = {
    type: "message",
    id: "msg_" + n,
    role: "assistant",
    status: "completed",
    content: [{ type: "output_text", text, annotations: [] }],
  };
  const response = { id: "resp_" + n, status: "in_progress", output: [] };
  res.writeHead(200, { "Content-Type": "text/event-stream" });
  const send = (packet) => res.write("data: " + JSON.stringify(packet) + "\n\n");
  send({ type: "response.created", response });
  send({
    type: "response.output_item.added",
    output_index: 0,
    item: { ...item, status: "in_progress", content: [] },
  });
  send({
    type: "response.output_text.delta",
    item_id: item.id,
    delta: text,
    content_index: 0,
    output_index: 0,
  });
  send({ type: "response.output_item.done", output_index: 0, item });
  send({ type: "response.completed", response: { ...response, status: "completed", output: [item] } });
  res.end();
});
try {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  process.env = {
    PATH: process.env.PATH,
    HOME: root,
    CODEX_HOME: root,
    TMPDIR: tmpdir(),
    NO_PROXY: "127.0.0.1",
    HTTPS_PROXY: "http://127.0.0.1:1",
  };
  writeFileSync(
    join(root, "config.toml"),
    `model_provider = "fixture"
check_for_update_on_startup = false
[model_providers.fixture]
name = "Fixture"
base_url = "http://127.0.0.1:${server.address().port}/v1"
wire_api = "responses"
`,
  );
  const options = {
    agent: { kind: "codex", executable },
    model: "default",
    signal: AbortSignal.timeout(25000),
  };
  const messages = [{ role: "user", content: "synthetic request" }];
  for (let n = 1; n <= 2; n++) {
    const answer = await runtime.run(options, messages, "test");
    assert.equal(answer, "response " + n);
    messages.push(
      { role: "assistant", content: answer },
      { role: "user", content: "synthetic request " + n },
    );
  }
  assert.equal(calls, 2);
  console.log("Codex app-server passed two turns with the loopback provider.");
} finally {
  runtime.stop();
  server.close();
  rmSync(root, { force: true, recursive: true, maxRetries: 3 });
}
