import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { prepareDesktop } from "../src/agents.ts";

test("mobile rejects desktop module initialization", async () => {
  await assert.rejects(prepareDesktop({ isDesktopApp: false }));
});

test("release metadata agrees and styles avoid expensive relational selectors", () => {
  const read = (path) => readFileSync(path, "utf8");
  const { version, minAppVersion } = JSON.parse(read("manifest.json"));
  assert.equal(JSON.parse(read("versions.json"))[version], minAppVersion);
  assert.equal(JSON.parse(read("package.json")).version, version);
  assert.doesNotMatch(read("styles.css"), /:has\s*\(/);
});
