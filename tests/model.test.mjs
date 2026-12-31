import test from "node:test";
import assert from "node:assert/strict";
import { complete, normalizeBase, noteMessages, endpoints } from "../src/model.ts";
globalThis.window = globalThis;
const model = { id: "x", model: "tiny", base: endpoints.Ollama, keyed: true };
const messages = noteMessages("writer", "be brief", "reply", "hello", "note");
const send = (
  transport,
  p = model,
  key = "sample",
  signal = new AbortController().signal,
  timeout = 500,
) => complete(transport, p, key, messages, signal, timeout);
const ok = {
  status: 200,
  text: JSON.stringify({ choices: [{ message: { content: "yes" }, finish_reason: "stop" }] }),
};
test("base URL policy and completion path", () => {
  for (const invalid of [
    "file:///a",
    "http://remote.test",
    "http://localhost.example",
    "https://user:pass@example.com",
    "https://example.com?url=other",
    "data:text/plain,abc",
    "https://example.com/#a",
  ])
    assert.throws(() => normalizeBase(invalid));
  assert.equal(normalizeBase("https://example.com/v1/chat/completions/"), "https://example.com/v1");
});
test("direct transport isolates secret and suppresses auth on keyless local profiles", async () => {
  for (const keyed of [true, false]) {
    let received;
    assert.equal(
      await send(
        (req) => {
          received = req;
          return ok;
        },
        { ...model, keyed },
      ),
      "yes",
    );
    assert.equal(received.url, "http://127.0.0.1:11434/v1/chat/completions");
    assert.equal(received.headers.Authorization, keyed ? "Bearer sample" : undefined);
    assert.deepEqual(JSON.parse(received.body), { messages, model: "tiny", stream: false });
  }
});
test("malformed replies, missing secrets and incomplete output fail closed", async () => {
  let n = 0;
  await assert.rejects(
    send(() => n++, model, null),
    /key/,
  );
  assert.equal(n, 0);
  for (const text of [
    "{}",
    "invalid",
    "null",
    ok.text.replace("stop", "length"),
    ok.text.replace("yes", " "),
    "a".repeat(2000001),
  ])
    await assert.rejects(
      send(() => ({ status: 200, text })),
      /incomplete/,
    );
  await assert.rejects(
    send(() => ({ status: 401, text: "private" })),
    /^Error: HTTP 401(?!.*private)/,
  );
  await assert.rejects(
    send(() => {
      throw Error("private");
    }),
    /^Error: Cannot reach(?!.*private)/,
  );
});
test("stop, timeout and over-budget messages never produce a late result", async () => {
  const controller = new AbortController();
  const hang = () => new Promise(() => {});
  const pending = send(hang, model, "k", controller.signal);
  controller.abort();
  await assert.rejects(pending, /Stopped/);
  await assert.rejects(send(hang, model, "k", undefined, 10), /timed out/);
  await assert.rejects(
    complete(() => ok, model, "k", [{ role: "user", content: "a".repeat(100001) }], controller.signal),
    /100,000/,
  );
});
