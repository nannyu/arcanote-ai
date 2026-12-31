import assert from "node:assert/strict";
import test from "node:test";
import { InterfaceLanguage, resolveLanguage } from "../src/i18n.ts";

test("follow system maps Chinese locales and uses English for other languages", () => {
  for (const tag of ["zh", "zh-CN", "zh-Hant-HK", "ZH_TW"]) {
    assert.equal(resolveLanguage("auto", tag), "zh");
    assert.equal(resolveLanguage("en", tag), "en");
  }
  for (const tag of ["en-GB", "fr-FR", "ja", "zhx", ""]) {
    assert.equal(resolveLanguage("auto", tag), "en");
    assert.equal(resolveLanguage("zh", tag), "zh");
  }
  assert.equal(resolveLanguage("invalid", "zh-CN"), "zh");
});
test("explicit language survives reload and ignores system changes until auto is restored", (t) => {
  const original = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  const win = Object.getOwnPropertyDescriptor(globalThis, "window");
  t.after(() => {
    for (const [key, desc] of [
      ["navigator", original],
      ["window", win],
    ]) {
      if (desc) Object.defineProperty(globalThis, key, desc);
      else delete globalThis[key];
    }
  });
  const system = { language: "zh-CN" };
  Object.defineProperty(globalThis, "navigator", { configurable: true, value: system });
  Object.defineProperty(globalThis, "window", { configurable: true, value: {} });
  let listener,
    changes = 0;
  const store = new Map([["existing", "笔记"]]);
  const plugin = {
    app: {
      loadLocalStorage: (key) => store.get(key),
      saveLocalStorage: (key, value) => store.set(key, value),
    },
    registerDomEvent: (_, type, callback) => {
      assert.equal(type, "languagechange");
      listener = callback;
    },
  };
  const setup = () => {
    const ui = new InterfaceLanguage(plugin, "test");
    ui.start(() => {
      changes++;
    });
    return ui;
  };
  let ui = setup();
  assert.equal(ui.choice, "auto");
  assert.equal(ui.select("en"), true);
  ui = setup();
  assert.equal(ui.choice, "en");
  system.language = "zh-HK";
  listener();
  assert.equal(changes, 0);
  assert.equal(ui.select("auto"), true);
  system.language = "en-US";
  listener();
  assert.equal(changes, 1);
  assert.equal(ui.select("invalid"), false);
  assert.deepEqual(
    [...store],
    [
      ["existing", "笔记"],
      ["test-ui-language", "auto"],
    ],
  );
});
