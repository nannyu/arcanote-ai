import fs from "node:fs";
import assert from "node:assert/strict";
import { webkit } from "playwright-core";
import { buildSync } from "esbuild";
const dist = "dist/arcanote-ai/";
const installCM = async (page) => {
  const cm = buildSync({
    stdin: {
      contents:
        "import * as state from '@codemirror/state';import * as view from '@codemirror/view';import * as commands from '@codemirror/commands';window.cmHost={'@codemirror/commands':commands,'@codemirror/state':state,'@codemirror/view':view}",
      resolveDir: process.cwd(),
    },
    write: false,
    bundle: true,
    platform: "browser",
  }).outputFiles[0].text;
  await page.addScriptTag({ content: cm });
};
const browser = await webkit.launch({ executablePath: process.env.WEBKIT_BIN, timeout: 10000 });
try {
  const p = await browser.newPage({
    locale: "zh-CN",
    isMobile: true,
    hasTouch: true,
    viewport: { width: 390, height: 844 },
  });
  const errors = [];
  p.setDefaultTimeout(6000);
  p.on("pageerror", (e) => errors.push(e.message));
  await p.route("**/*", (r) =>
    r.request().url() === "https://sample.test/"
      ? r.fulfill({ contentType: "text/html", body: "<!doctype html>" })
      : r.abort(),
  );
  await p.goto("https://sample.test/");
  await p.setContent(
    '<meta name="viewport" content="width=device-width,initial-scale=1"><body class="is-mobile is-ios is-phone theme-light"><div class="workspace-leaf-content" style="width:100%;height:100%;display:flex;flex-direction:column"><div class="view-content"><h2 class="inline-title">智能笔记</h2></div></div>',
  );
  if (process.env.OBSIDIAN_CSS) await p.addStyleTag({ path: process.env.OBSIDIAN_CSS });
  await p.addStyleTag({
    content:
      "*{box-sizing:border-box}body{margin:0}.view-content{overflow:auto}.modal-container{position:fixed;inset:0;background:white;z-index:2000}.modal{height:100%;overflow:auto}.modal svg,button svg{width:18px;height:18px}",
  });
  await p.addStyleTag({ path: dist + "styles.css" });
  await installCM(p);
  await p.evaluate(() => {
    Object.assign(HTMLElement.prototype, {
      createEl(tag, o = {}) {
        const el = document.createElement(tag);
        this.append(el);
        if (o.cls) el.className = o.cls;
        for (const k of ["type", "value", "placeholder"]) if (k in o) el[k] = o[k];
        if (o.text) el.textContent = o.text;
        return el;
      },
      createSpan(o) {
        return this.createEl("span", o);
      },
      createDiv(o) {
        return this.createEl("div", o);
      },
      addClass(s) {
        this.classList.add(s);
      },
      removeClass(s) {
        this.classList.remove(s);
      },
      empty() {
        this.replaceChildren();
      },
      setText(t) {
        this.textContent = t;
      },
    });
    window.createEl = (tag) => document.createElement(tag);
    window.createDiv = () => document.createElement("div");
    window.createSpan = () => document.createElement("span");
    const icons = {},
      commands = (window.commands = {}),
      events = (window.events = {});
    class Modal {
      constructor() {
        this.containerEl = document.body.createDiv({ cls: "modal-container" });
        this.modalEl = this.containerEl.createDiv({ cls: "modal" });
        this.titleEl = this.modalEl.createDiv({ cls: "modal-header" }).createDiv({ cls: "modal-title" });
        this.contentEl = this.modalEl.createDiv({ cls: "modal-content" });
      }
      close() {
        this.onClose?.();
        this.containerEl.remove();
      }
      open() {
        this.onOpen();
      }
      setTitle(s) {
        this.titleEl.setText(s);
      }
    }
    class Plugin {
      addSettingTab() {}
      registerInterval() {}
      registerDomEvent() {}
      register() {}
      registerEvent() {}
      registerMarkdownPostProcessor() {}
      addRibbonIcon() {}
      registerEditorExtension(ext) {
        this.ext = ext;
      }
      addCommand(cmd) {
        commands[cmd.id] = cmd;
      }
    }
    window.host = {
      getLanguage: () => "en",
      FuzzySuggestModal: class {},
      Plugin,
      PluginSettingTab: class {},
      MarkdownView: class {},
      Modal,
      Platform: { isMobile: true },
      addIcon: (key, svg) => (icons[key] = svg),
      setIcon: (el, key) => (el.innerHTML = '<svg viewBox="0 0 100 100">' + icons[key] + "</svg>"),
      Notice: class {
        constructor(t) {
          window.notice = t;
        }
      },
    };
  });
  await p.addScriptTag({
    content:
      "window.module={exports:{}};window.require=k=>{if(k==='obsidian')return window.host;if(window.cmHost[k])return window.cmHost[k];throw Error('Unavailable mobile dependency: '+k)};" +
      fs.readFileSync(dist + "main.js", "utf8"),
  });
  await p.evaluate(async () => {
    const { commands, events } = window;
    const { EditorView } = window.cmHost["@codemirror/view"];
    const z = (window.plugin = new module.exports.default());
    const store = new Map([
      [
        "scroll-ai-profiles",
        [{ id: "test", base: "https://example.com/v1", model: "sample", keyed: false }],
      ],
      [
        "scroll-ai-chats",
        {
          id: "one",
          rows: [{ id: "one", title: "旧对话", value: { model: "test", history: [], draft: "旧草稿" } }],
        },
      ],
      ["scroll-ai-page-legacy", { model: "test", role: "旧角色" }],
      ["scroll-ai-ui-language", "zh"],
    ]);
    const parent = { children: [{ name: "智能笔记.md" }], isRoot: () => true };
    let current = null;
    const leaf = {
      openFile: async (file) => {
        const contentEl = document.querySelector(".view-content");
        if (current) current.editor.cm.destroy();
        const cm = new EditorView({ parent: contentEl, doc: file.data, extensions: z.ext });
        current = {
          file,
          containerEl: contentEl.parentElement,
          contentEl,
          getMode: () => "source",
          getViewData: () => cm.state.doc.toString(),
          editor: {
            cm,
            getSelection: () => "",
            getCursor: () => 0,
            posToOffset: () => 0,
            focus: () => cm.focus(),
          },
          save: async () => {
            file.data = cm.state.doc.toString();
          },
        };
        events["file-open"]();
      },
    };
    z.app = {
      loadLocalStorage: (k) => store.get(k),
      saveLocalStorage: (k, v) => store.set(k, v),
      fileManager: { getNewFileParent: () => parent },
      vault: { create: async (path, data) => ({ path, data }) },
      workspace: {
        getActiveViewOfType: () => current,
        getActiveFile: () => current?.file,
        getLeaf: () => leaf,
        on: (name, fn) => (events[name] = fn),
        onLayoutReady: (fn) => fn(),
      },
    };

    await z.onload();
    if (
      z.profiles[0]?.model !== "sample" ||
      z.secretKey("test") !== "scroll-ai-test" ||
      z.page("legacy")?.role !== "旧角色" ||
      z.uiLanguage.choice !== "zh" ||
      z.session.draft !== "旧草稿"
    ) {
      throw Error("Legacy vault data was not restored");
    }
    z.ask = async (id, messages) => {
      if (messages[0].content.startsWith("Reply in")) return "手机助手回复";
      if (!messages[0].content.includes("手机固定背景")) throw Error("Missing preset");
      return messages[0].content.includes("Summarize")
        ? "早期摘要"
        : '[[秋天]]\n~~~html\n<p>树叶</p><script>throw 1</script><img src="https://example.invalid/test">\n~~~\n~~~md\n**星光**\n~~~\n~~~svg\n<svg xmlns="http://www.w3.org/2000/svg"><text x="2" y="18">星月</text></svg>\n~~~';
    };
    commands["create-smart-note"].callback();
    window.note = () => current.file;
    window.append = (text) => {
      const cm = current.editor.cm,
        n = cm.state.doc.toString().lastIndexOf("\n<!-- arcanote-ai:smart:");
      cm.dispatch({
        changes: { from: n, insert: text },
        selection: { anchor: n + text.length },
        userEvent: "input.type",
      });
    };
  });
  const btn = (name) => p.getByRole("button", { name, exact: true });
  await btn("发送").waitFor();
  const dock = async (width, height, keyboard, visual, tools = 0, offset = 0, below = 0) => {
    await p.setViewportSize({ width, height });
    const covered = Math.max(keyboard, visual),
      nav = covered ? 0 : 96;
    const box = await p.evaluate(
      async ({ keyboard, visual, tools, offset, below, covered, nav }) => {
        const root = document.documentElement;
        root.style.setProperty("--keyboard-height", keyboard + "px");
        document.body.style.setProperty("--native-toolbar-clearance", "96px");
        document.body.style.setProperty("--mobile-toolbar-height", tools + "px");
        document.querySelector(".workspace-leaf-content").style.height = innerHeight - below + "px";
        Object.defineProperties(visualViewport, {
          height: { value: innerHeight - visual - offset, configurable: true },
          offsetTop: { value: offset, configurable: true },
        });
        visualViewport.dispatchEvent(new Event("resize"));
        document.querySelector("#native")?.remove();
        const mask = document.body.createDiv({ cls: tools ? "mobile-toolbar" : "system" });
        mask.id = "native";
        mask.style.cssText =
          "position:fixed;inset:auto 0 0;height:" +
          (covered + tools + nav) +
          "px;background:#ddd;z-index:9999";
        await new Promise((done) =>
          requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(done))),
        );
        const bar = document.querySelector(".sai-scroll-dock"),
          send = bar.querySelector(".mod-cta");
        const b = bar.getBoundingClientRect(),
          r = send.getBoundingClientRect(),
          fab = document.querySelector(".sai-fab");
        return {
          top: b.top,
          bottom: b.bottom,
          width: r.width,
          height: r.height,
          right: r.right,
          fits: bar.scrollWidth <= bar.clientWidth,
          editor: bar.previousElementSibling.getBoundingClientRect().bottom,
          clear: fab.hidden || fab.getBoundingClientRect().bottom <= b.top,
          reachable: send.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)),
        };
      },
      { keyboard, visual, tools, offset, below, covered, nav },
    );
    const detail = JSON.stringify({ width, height, keyboard, visual, tools, offset, below, box });
    assert(Math.abs(box.bottom - (height - covered - tools - nav)) < 1 && box.top >= offset, detail);
    assert(box.editor <= box.top + 1 && box.clear && box.fits && box.reachable, detail);
    assert(box.width >= 44 && box.height >= 44 && (!covered || box.right <= width - 54), detail);
  };
  await dock(390, 844, 0, 0);
  await dock(375, 667, 300, 0);
  await dock(844, 390, 0, 180, 44, 10);
  await dock(390, 844, 305, 305, 44, 0, 305);
  await dock(390, 844, 0, 0);
  await btn("智能笔记设置").tap();
  await p.evaluate(() => document.querySelector("#native").remove());
  await p.getByLabel("预设提示词").fill("手机固定背景");
  await p.getByLabel("保留最近行数").fill("2");
  await btn("保存设置").tap();
  await p.waitForTimeout(150);
  assert.equal(await p.evaluate(() => window.notice), "已保存本页设置");
  await btn("保存设置").waitFor({ state: "detached" });
  await p.evaluate(() => window.append("旧文\n今天\n第一问"));
  await p.evaluate(() => window.plugin.pages.view.editor.cm.focus());
  await dock(390, 844, 310, 310);
  await btn("发送").tap();
  assert(
    await p.evaluate(() => window.plugin.pages.view.editor.cm.hasFocus),
    "send should retain editor focus",
  );
  await dock(390, 844, 0, 0);
  console.log(
    "PASS smart dock, native and visual keyboard, offset, toolbar, rotation, resized leaf, FAB, touch focus",
  );
  await p.locator(".sai-scroll-ink").first().waitFor();
  await p.frameLocator('iframe[title="HTML 预览"]').getByText("树叶").waitFor();
  await p.frameLocator('iframe[title="MD 预览"]').getByText("星光").waitFor();
  await p.frameLocator('iframe[title="SVG 预览"]').getByText("星月").waitFor();
  assert.equal(await p.locator(".sai-scroll-rule").count(), 2);
  const switchLanguage = async (choice) => {
    await p.evaluate((value) => {
      const z = window.plugin;
      if (z.uiLanguage.select(value)) z.refreshLanguage();
    }, choice);
  };
  const originalNote = await p.evaluate(() => window.note());
  await switchLanguage("en");
  await btn("Send").waitFor();
  assert.deepEqual(await p.locator(".sai-scroll-rule").allTextContents(), ["Reply", "Continue"]);
  await switchLanguage("auto");
  await btn("发送").waitFor();
  assert.deepEqual(await p.locator(".sai-scroll-rule").allTextContents(), ["回信", "续写"]);
  assert.deepEqual(await p.evaluate(() => window.note()), originalNote);
  console.log("PASS language switch in an open smart note preserves content");
  assert.equal(await p.locator(".sai-scroll-preview").first().getAttribute("sandbox"), "");
  assert.equal(await p.frameLocator('iframe[title="HTML 预览"]').locator("script,img").count(), 0);
  assert(await p.locator(".sai-scroll-bar").evaluate((el) => el.scrollWidth <= el.clientWidth));
  const file = await p.evaluate(() => window.note());
  assert.equal(file.path, "智能笔记 1.md");
  assert(!file.data.includes("手机固定背景") && file.data.includes("[[秋天]]"));
  await p.evaluate(() => document.querySelector("#native")?.remove());
  await p.locator(".sai-fab").tap();
  const assistant = p.locator(".sai-assistant");
  assert.equal(await assistant.locator(".modal-title").textContent(), "Arcanote AI · 秘页");
  assert.equal(await assistant.locator("textarea").inputValue(), "旧草稿");
  console.log("PASS legacy profiles, secret references, page settings, language and chat draft");
  await assistant.locator("textarea").fill("请帮我修改");
  await assistant.locator("button.mod-cta").tap();
  await assistant.getByText("手机助手回复").waitFor();
  await p.evaluate(() => {
    Object.defineProperty(visualViewport, "height", { value: 490, configurable: true });
    visualViewport.dispatchEvent(new Event("resize"));
  });
  await p.waitForTimeout(150);
  const box = await assistant.locator("button.mod-cta").boundingBox();
  assert(box.y + box.height <= 490 && box.x + box.width <= 390, JSON.stringify(box));
  await assistant.locator(".sai-close").tap();
  await assistant.waitFor({ state: "detached" });
  console.log("PASS assistant touch, keyboard and dismissal");
  assert.deepEqual(errors, []);
  console.log("PASS page settings, summary, HTML, SVG and Markdown preview");
} finally {
  await browser.close();
}
