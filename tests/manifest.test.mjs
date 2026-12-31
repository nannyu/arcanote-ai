import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const json = (name) => JSON.parse(readFileSync(new URL("../" + name, import.meta.url), "utf8"));

test("directory metadata and plugin packages describe the same release", () => {
  const manifest = json("manifest.json");
  assert.equal(manifest.name, "Arcanote AI");
  assert.equal(manifest.id, "arcanote-ai");
  assert.match(manifest.version, /^\d+\.\d+\.\d+$/);
  assert.equal(json("versions.json")[manifest.version], manifest.minAppVersion);
  for (const file of ["package.json", "package-lock.json"]) {
    assert.equal(json(file).version, manifest.version);
    assert.equal(json(file).name, manifest.id);
  }
  assert.ok(manifest.description.length <= 250 && manifest.description.endsWith("."));
  assert.equal(manifest.isDesktopOnly, false);
});
