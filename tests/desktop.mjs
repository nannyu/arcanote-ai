import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { mkdtempSync, writeFileSync, mkdirSync, cpSync, readFileSync, existsSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, basename } from "node:path";
import { randomBytes } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";
import { chromium } from "playwright-core";

const root = mkdtempSync(join(tmpdir(), "arcanote-ai-")),
  profile = join(root, "profile"),
  vault = join(root, "Sample");
const config = join(vault, ".obsidian");
const executable = join(root, "sample agent");
writeFileSync(
  executable,
  `#!${process.execPath}
const out=x=>console.log(JSON.stringify(x));
require("node:readline").createInterface({input:process.stdin}).on("line",s=>{
 const {id,method,params}=JSON.parse(s);
 const result={initialize:{protocolVersion:1},"session/new":{sessionId:"demo",models:{availableModels:[{modelId:"local-test"}]}},"session/set_model":{},"session/prompt":{stopReason:"end_turn",usage:{inputTokens:9,outputTokens:11}}};
 if(method==="session/prompt"){
  out({method:"session/update",params:{sessionId:"demo",update:{sessionUpdate:"agent_message_chunk",content:{type:"text",text:"Agent says hello "+require("node:path").basename(process.cwd())}}}});
 }
 out({id,result:result[method]});
});
`,
  { mode: 0o700 },
);
mkdirSync(profile);
mkdirSync(config, { recursive: true });
cpSync("dist/arcanote-ai", join(config, "plugins/arcanote-ai"), { recursive: true });
writeFileSync(join(config, "community-plugins.json"), '["arcanote-ai"]');
writeFileSync(join(config, "app.json"), "{}");
writeFileSync(join(vault, "Field guide.md"), "Alder blossoms in February.");
writeFileSync(
  join(profile, "obsidian.json"),
  JSON.stringify({
    vaults: { [randomBytes(8).toString("hex")]: { path: vault, ts: Date.now(), open: true } },
    disableUpdate: true,
  }),
);
if (process.env.OBSIDIAN_ASAR)
  cpSync(process.env.OBSIDIAN_ASAR, join(profile, basename(process.env.OBSIDIAN_ASAR)));
const calls = [];
const api = createServer(async (req, res) => {
  let raw = "";
  for await (const chunk of req) raw += chunk;
  if (req.url != "/v1/chat/completions" || req.headers.authorization !== "Bearer demo") {
    res.writeHead(403);
    res.end();
    return;
  }
  const data = JSON.parse(raw);
  calls.push(data);
  const prompt = data.messages.at(-1).content;
  const delayed = prompt.includes("delay-test");
  if (delayed) await sleep(1200);
  res.writeHead(200, { "Content-Type": "application/json" });
  res.end(
    JSON.stringify({
      usage: { prompt_tokens: 123, completion_tokens: 45 },
      choices: [
        {
          message: {
            content: delayed
              ? "Too late"
              : 'Alder · 赤杨\n\n赤杨常在早春展叶前开花。辨认它时，可以先看枝头垂下的细长花序，再找去年的小球果。\n\n~~~html\n<div style="background:#e1eee7;color:#224e42;border-radius:10px;padding:16px"><b>野外观察记录</b><p>二月 · 溪边　｜　花序下垂，叶芽尚未展开</p></div><script>throw 1</script>\n~~~',
          },
          finish_reason: "stop",
        },
      ],
    }),
  );
});
await new Promise((ok) => api.listen(0, "127.0.0.1", ok));
const exe = process.env.OBSIDIAN_BIN ?? "/Applications/Obsidian.app/Contents/MacOS/Obsidian";
assert.ok(existsSync(exe), "Set OBSIDIAN_BIN");
const proc = spawn(
  exe,
  ["--user-data-dir=" + profile, "--remote-debugging-port=0", "--no-proxy-server", "--use-mock-keychain"],
  { stdio: "ignore" },
);
let browser, p;
try {
  const file = join(profile, "DevToolsActivePort");
  for (let i = 0; i < 80 && !existsSync(file); i++) await sleep(200);
  browser = await chromium.connectOverCDP("http://127.0.0.1:" + readFileSync(file, "utf8").split("\n")[0], {
    timeout: 8000,
  });
  await sleep(3200);
  p = browser.contexts()[0].pages()[0];
  p.setDefaultTimeout(6500);
  const errors = [];
  p.on("pageerror", (e) => errors.push(e.message));
  p.on("console", (m) => {
    if (m.type() === "error") console.log(m.text().slice(0, 180));
  });
  p.on("pageerror", (e) => console.log(e.stack?.slice(0, 360)));
  const trust = p.getByText(/信任仓库作者并启用插件|Trust author and enable plugins/);
  if (await trust.count()) await trust.first().click();
  await p.waitForFunction(() => window.app?.plugins?.plugins["arcanote-ai"]?.active);
  if (await p.locator(".modal.mod-settings").count()) await p.keyboard.press("Escape");
  await sleep(1500);
  await p.evaluate(() => app.setting.open());
  await sleep(350);
  await p.evaluate(() => {
    app.setting.openTabById("arcanote-ai");
  });
  await sleep(250);
  const prefs =
    browser
      .contexts()[0]
      .pages()
      .find((q) => q !== p) ?? p;
  prefs.setDefaultTimeout(4500);
  const locale = prefs.locator(".sai-interface-language select");
  assert.equal(await locale.inputValue(), "auto");
  assert.equal(
    await p.evaluate(() => app.plugins.plugins["arcanote-ai"].manifest.name),
    "Arcanote AI",
  );
  const system = await p.evaluate(() => navigator.language);
  const commandName = () => p.evaluate(() => app.commands.commands["arcanote-ai:assistant"].name);
  assert.match(await commandName(), /^zh/i.test(system) ? /打开 AI 助手/ : /Open AI assistant/);
  await locale.selectOption("zh");
  await prefs.getByText("本机模型", { exact: true }).waitFor();
  assert.match(await commandName(), /打开 AI 助手/);
  await locale.selectOption("en");
  await prefs.getByText("Models on this device", { exact: true }).waitFor();
  assert.match(await commandName(), /Open AI assistant/);
  console.log("Follow system, Chinese and English settings and commands OK");
  let form = prefs.locator(".sai-scroll-form");
  await form
    .locator("input")
    .nth(0)
    .fill("http://127.0.0.1:" + api.address().port + "/v1");
  await form.locator("input").nth(1).fill("test-model");
  await form.locator("input").nth(2).fill("demo");
  await form.locator("button.mod-cta").click();
  await p.waitForFunction(() => app.plugins.plugins["arcanote-ai"].profiles.length === 1);
  const agents = prefs.locator(".sai-agents");
  await agents.locator("summary").click();
  await agents.locator("select").selectOption("acp");
  await agents.locator("input").first().fill(executable);
  await agents.locator("button").first().click();
  await agents.locator("small").filter({ hasText: "local-test" }).waitFor();
  await agents.locator("input").last().fill("local-test");
  await agents.locator("button").last().click();
  await p.waitForFunction(() => app.plugins.plugins["arcanote-ai"].profiles.length === 2);
  await p.evaluate(() => app.setting.close());
  await p.bringToFront();
  form = p.locator(".sai-scroll-form");
  const cmd = (id) => p.evaluate((id) => app.commands.executeCommandById("arcanote-ai:" + id), id);
  const content = () => p.evaluate(() => app.workspace.activeEditor.editor.getValue());
  await cmd("create-smart-note");
  const bar = p.locator(".sai-scroll-bar");
  await bar.waitFor();
  await bar.locator("button").first().click();
  await form.locator("input").first().fill("Botanist");
  await form.locator("textarea").fill("Use bilingual terms");
  await form.locator("button.mod-cta").click();
  await form.waitFor({ state: "hidden" });
  await p.evaluate(() => app.workspace.activeEditor.editor.focus());
  await p.keyboard.insertText("溪边的树还没长叶子，枝头已经有了花序。它可能是什么树？");
  await bar.locator("button.mod-cta").click();
  await p.locator("iframe.sai-scroll-preview").first().waitFor();
  assert.match(await content(), /Alder/);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].model, "test-model");
  assert.match(calls[0].messages[0].content, /Botanist\n\nUse bilingual/);
  assert.doesNotMatch(await content(), /Botanist|demo|test-model/);
  const frame = p.locator("iframe.sai-scroll-preview").first();
  assert.equal(await frame.getAttribute("sandbox"), "");
  assert.doesNotMatch(await frame.getAttribute("srcdoc"), /<script>/);
  if (process.env.CAPTURE) {
    await p.locator(".notice").first().waitFor({ state: "hidden" });
    await p.locator(".sai-scroll-page").first().screenshot({ path: "dist/note.png", scale: "css" });
  }
  console.log("Smart note, secret, transport, page instructions, isolated preview OK");
  await bar.locator("button").nth(1).click();
  await frame.waitFor({ state: "hidden" });
  await bar.locator("button").nth(1).click();
  await frame.waitFor();
  await cmd("convert-to-plain");
  await bar.waitFor({ state: "hidden" });
  await cmd("convert-to-smart");
  await bar.waitFor();
  await p.evaluate(() => app.workspace.activeEditor.editor.focus());
  await p.keyboard.insertText("delay-test");
  await bar.locator(".mod-cta").click();
  await sleep(250);
  await p.evaluate(() => app.workspace.activeEditor.editor.replaceRange("updated ", { line: 0, ch: 0 }));
  await sleep(1400);
  assert.equal(calls.length, 2);
  assert.doesNotMatch(await content(), /Too late/);
  await bar.locator(".mod-cta").click();
  await sleep(200);
  await bar.locator(".mod-cta").click();
  await sleep(1400);
  assert.equal(calls.length, 3);
  assert.doesNotMatch(await content(), /Too late/);
  console.log("Source, conversion, stale reply and stop OK");
  await p.evaluate(() =>
    app.workspace.activeEditor.editor.setSelection({ line: 0, ch: 0 }, { line: 0, ch: 7 }),
  );
  await cmd("ask-selection");
  const dialog = p.locator(".sai-assistant");
  await dialog.locator("textarea").fill("@");
  await p.locator(".suggestion-item").filter({ hasText: "Field guide" }).first().click();
  await dialog.locator(".sai-refs button").nth(1).waitFor();
  await dialog.locator("textarea").fill("Which tree?");
  const review = p.locator("dialog.ai-review[open]");
  await dialog.locator(".ai-tools button").nth(1).click();
  assert.match(await review.textContent(), /February/);
  assert.equal(calls.length, 3);
  await review.locator("header button").click();
  await dialog.locator("button.mod-cta").click();
  await dialog.locator(".sai-answer").waitFor();
  assert.match(calls.at(-1).messages.at(-1).content, /updated[\s\S]*February/);
  assert.doesNotMatch(calls.at(-1).messages.at(-1).content, /delay-test/);
  await dialog.locator(".ai-tools button").last().click();
  assert.match(await review.textContent(), /369.*135/);
  for (const [i, v] of ["1", "2", "10", "1000"].entries()) await review.locator("input").nth(i).fill(v);
  assert.match(await review.textContent(), /0.00064.*9.99936.*496/);
  await review.locator("header button").click();
  await dialog.locator(".sai-answer .sai-tools button").first().click();
  assert.equal(await dialog.locator(".ai-tabs span").count(), 2);
  await dialog.locator("textarea").fill("branch draft");
  await dialog.locator(".ai-tabs span").last().locator("button").first().click();
  assert.equal(await dialog.locator("textarea").inputValue(), "");
  await dialog.locator(".ai-tabs span").first().locator("button").first().click();
  assert.equal(await dialog.locator("textarea").inputValue(), "branch draft");
  await dialog.locator(".sai-answer button").last().click();
  await dialog.waitFor({ state: "hidden" });
  assert.match(await content(), /^updated\n\nAlder/);
  await p.locator(".sai-fab").click();
  await dialog.waitFor();
  assert.equal(await dialog.locator(".modal-title").textContent(), "Arcanote AI");
  if (process.env.CAPTURE) {
    await sleep(350);
    await dialog.locator(".sai-transcript").evaluate((el) => (el.scrollTop = el.scrollHeight));
    await dialog.screenshot({ path: "dist/assistant.png", scale: "css" });
  }
  await p.setViewportSize({ width: 390, height: 760 });
  await sleep(300);
  assert.ok(
    await dialog.evaluate(
      (d) =>
        d.scrollWidth <= d.clientWidth + 1 &&
        d.querySelector(".mod-cta").getBoundingClientRect().right <= innerWidth,
    ),
  );
  await p.keyboard.press("Escape");
  await p.evaluate(async () => {
    await app.plugins.disablePlugin("arcanote-ai");
    const saved = app.loadLocalStorage("arcanote-ai-profiles");
    app.saveLocalStorage("arcanote-ai-profiles", [
      ...saved,
      { ...saved[1], id: "legacy", agent: { ...saved[1].agent, kind: "retired" } },
    ]);
    await app.plugins.enablePlugin("arcanote-ai");
  });
  assert.equal(await p.evaluate(() => app.plugins.plugins["arcanote-ai"].profiles.length), 2);
  assert.equal(await p.evaluate(() => app.plugins.plugins["arcanote-ai"].uiLanguage.choice), "en");
  await cmd("assistant");
  assert.equal(await dialog.locator("textarea").inputValue(), "branch draft");
  await dialog.locator(".ai-tabs span").first().locator("button").last().click();
  await dialog.locator(".ai-tabs > button").click();
  await review.locator("section button").first().click();
  assert.equal(await dialog.locator("textarea").inputValue(), "branch draft");
  await p.keyboard.press("Escape");
  const beforeEdit = await content();
  const edit = async () => {
    await p.evaluate(() =>
      app.workspace.activeEditor.editor.setSelection({ line: 0, ch: 0 }, { line: 0, ch: 7 }),
    );
    await cmd("edit-selection");
    await review.locator("textarea").fill("rewrite the heading");
    await review.locator("footer button").first().click();
    await review.locator("ins").waitFor();
    assert.equal(await content(), beforeEdit);
    assert.doesNotMatch(calls.at(-1).messages.at(-1).content, /February|branch draft|delay-test/);
  };
  await edit();
  await review.locator("footer button").nth(1).click();
  assert.equal(await content(), beforeEdit);
  await edit();
  await review.locator("footer button").last().click();
  assert.match(await content(), /^Alder/);
  console.log("Inspector, usage, restart, history, fork, draft isolation, reject and apply OK");
  await p.evaluate(() =>
    app.workspace.activeEditor.editor.setSelection({ line: 0, ch: 0 }, { line: 0, ch: 5 }),
  );
  await cmd("edit-selection");
  await review.locator("textarea").fill("replace");
  await review.locator("footer button").first().click();
  await review.locator("ins").waitFor();
  await p.evaluate(() => app.workspace.activeEditor.editor.replaceRange("changed ", { line: 0, ch: 0 }));
  await review.locator("footer button").last().click();
  assert.match(await content(), /^changed Alder/);
  assert(await review.locator("footer button").last().isDisabled());
  await review.locator("header button").click();
  await cmd("create-smart-note");
  await p.waitForFunction(() => app.workspace.getActiveFile()?.basename.endsWith(" 1"));
  await p.evaluate(() => app.workspace.activeEditor.editor.focus());
  await sleep(300);
  await p.keyboard.insertText("Test keyboard shortcut");
  await sleep(120);
  await p.keyboard.press(process.platform === "darwin" ? "Meta+Enter" : "Control+Enter");
  await p.waitForFunction(() => app.workspace.activeEditor.editor.getValue().includes("Alder"));
  await p.keyboard.press(process.platform === "darwin" ? "Meta+z" : "Control+z");
  await p.waitForFunction(() => !app.workspace.activeEditor.editor.getValue().includes("Alder"));
  assert.match(await content(), /Test keyboard shortcut/);
  console.log("Keyboard send and undo OK");
  await cmd("assistant");
  await dialog.locator("select").selectOption({ index: 1 });
  await dialog.locator("textarea").fill("agent fixture");
  await dialog.locator("button.mod-cta").click();
  await dialog.locator(".sai-answer").filter({ hasText: "Agent says hello arcanote-agent-" }).waitFor();
  await dialog.locator(".sai-agent-scope input").check();
  await dialog.locator("textarea").fill("work in vault");
  await dialog.locator("button.mod-cta").click();
  await dialog.locator(".sai-answer").filter({ hasText: "Agent says hello Sample" }).waitFor();
  console.log("CLI settings, model discovery, temporary directory and vault opt-in OK");
  await p.keyboard.press("Escape");
  await p.evaluate(() => app.plugins.disablePlugin("arcanote-ai"));
  assert.equal(await p.locator(".sai-scroll-bar,.sai-fab").count(), 0);
  assert.deepEqual(errors, []);
  console.log("Selection, @ note, writeback, 390px layout and teardown OK");
} catch (e) {
  if (p) {
    console.error((await p.locator("body").innerText()).slice(-650));
    await p.screenshot({ path: "dist/test-failure.png" });
  }
  throw e;
} finally {
  api.close();
  api.closeAllConnections();
  await browser?.close();
  if (proc.exitCode === null) {
    proc.kill("SIGTERM");
    await sleep(1300);
    if (proc.exitCode === null && !proc.signalCode) proc.kill("SIGKILL");
  }
  rmSync(root, { recursive: true, force: true });
}
