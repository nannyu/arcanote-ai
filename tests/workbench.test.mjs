import { test } from "node:test";
import assert from "node:assert/strict";
import { Chats, changes, meter } from "../src/workbench.ts";
const fixture = () => {
  const data = new Map();
  return {
    data,
    loadLocalStorage: (key) => structuredClone(data.get(key)),
    saveLocalStorage: (key, value) => data.set(key, structuredClone(value)),
  };
};
test("switch, close, reload and reopen independent local branches", () => {
  const storage = fixture(),
    tabs = new Chats(storage, "one");
  tabs.save({ draft: "first", history: ["a", "b"] }, "original");
  const original = tabs.id;
  tabs.create({ draft: "second", history: ["a"] }, "fork", true);
  const fork = tabs.id;
  tabs.close(original);
  const loaded = new Chats(storage, "one");
  assert.equal(loaded.id, fork);
  assert.equal(loaded.current.branch, true);
  assert.equal(loaded.select(original).draft, "first");
  assert.deepEqual(loaded.select(fork).history, ["a"]);
  assert.equal(new Chats(storage, "other").rows.length, 0);
});
test("selection diff reconstructs both Unicode originals", () => {
  for (const [a, b] of [
    ["a😃b", "a😇b"],
    ["x", "x"],
    ["foo", "foobar"],
    ["one\ntwo", "two"],
    ["text", ""],
  ]) {
    const [prefix, del, ins, suffix] = changes(a, b);
    assert.equal(prefix + del + suffix, a);
    assert.equal(prefix + ins + suffix, b);
    if (a.includes("😃")) assert.equal(del, "😃");
  }
});
test("counts only reported usage per model and resets at a month boundary", () => {
  const storage = fixture(),
    m = meter(storage, "scope", "local");
  storage.saveLocalStorage("scope:meter:local", {
    month: "2000-1",
    input: 999,
    rate: ["1", "2", "3", "4"],
  });
  m.record({ input: 42, output: 10 });
  m.record();
  m.record({ input: -4, output: 4 });
  meter(storage, "scope", "other").record({ input: 1, output: 2 });
  const r = storage.loadLocalStorage("scope:meter:local");
  assert.deepEqual([r.input, r.output, r.missing, ...r.rate], [42, 10, 2, "1", "2", "3", "4"]);
});
