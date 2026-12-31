import { isolateHistory } from "@codemirror/commands";
import { addIcon, removeIcon, MarkdownView, Modal, Notice, Platform, TFolder, setIcon } from "obsidian";
import type { EditorView } from "@codemirror/view";
import type ArcanoteAI from "./main";
import { followViewport } from "./viewport";
import { mobileHeader } from "./mobile-header";
import { act, button, sendLabel, stopLabel } from "./ui";
import { t } from "./i18n";
import { label, noteMessages } from "./model";
import { scrollEditor, readingPreview } from "./smart-editor";
import {
  convertNote,
  noteFooter,
  turnMarker,
  scrollPath,
  smartNote,
  withSettings,
  replyToNote,
  appendReply,
  type SmartSettings,
  type Memory,
} from "./smartNote";
const glyph = "sai-scroll";
const cm = (v: MarkdownView) => (v.editor as typeof v.editor & { cm: EditorView }).cm;
const settingsTitle = () => t("Smart note settings", "智能笔记设置");
const smartTitle = () => t("Smart note", "智能笔记");

class PageSettings extends Modal {
  constructor(
    private z: ArcanoteAI,
    private id: string,
    private apply: (value: SmartSettings) => Promise<void>,
  ) {
    super(z.app);
  }
  onClose() {
    this.contentEl.empty();
  }
  onOpen() {
    mobileHeader(this);
    this.setTitle(settingsTitle());
    const root = this.contentEl;
    root.addClass("sai-scroll-form");
    const saved = this.z.page(this.id);
    const value = saved ?? this.z.defaults();
    if (!saved)
      root.createEl("small", {
        text: t(
          "This device has no settings for this page. Choose a model before sending.",
          "本机没有该页配置。请先选择模型。",
        ),
      });
    if (!this.z.profiles.length) {
      root.createEl("p", {
        text: t("Add a model in Settings → Arcanote AI.", "请先在设置 → Arcanote AI 添加模型。"),
      });
      return;
    }
    const field = (name: string) => root.createEl("label", { text: name });
    const model = field(t("Model", "模型")).createEl("select");
    for (const p of this.z.profiles) model.createEl("option", { text: label(p), value: p.id });
    if (this.z.profiles.some((p) => p.id === value.model)) model.value = value.model;
    const role = field(t("Role", "角色")).createEl("input", {
      value: value.role,
      placeholder: t("e.g. A precise copy editor", "例如，严谨的中文编辑"),
    });
    role.maxLength = 300;
    const preset = field(t("Instructions", "预设提示词")).createEl("textarea");
    preset.maxLength = 8000;
    preset.rows = 5;
    preset.value = value.preset;
    const lines = field(t("Recent lines (1–10000)", "保留最近行数（1–10000）")).createEl("input", {
      type: "number",
      placeholder: t("Auto · up to 80", "自动 · 最多 80 行"),
    });
    lines.min = "1";
    lines.max = "10000";
    lines.inputMode = "numeric";
    if (value.lines !== "auto") lines.value = String(value.lines);
    root.createEl("small", {
      text: t(
        "Sending shares this page, role and instructions with the selected provider. Summaries of older lines may cost extra. Settings stay on this device.",
        "发送时会将本页正文、角色和预设发给选定的服务商。旧文摘要可能额外计费。配置保存在本机。",
      ),
    });
    const save = button(
      root,
      t("Save settings", "保存设置"),
      () =>
        void act(async () => {
          if (!lines.checkValidity()) throw Error(t("Choose 1–10000 lines.", "请指定 1 到 10000 行。"));
          this.z.profile(model.value);
          save.disabled = true;
          try {
            await this.apply({
              role: role.value,
              model: model.value,
              preset: preset.value,
              lines: lines.value ? Number(lines.value) : "auto",
            });
            this.close();
          } finally {
            save.disabled = false;
          }
        }),
    );
    save.addClass("mod-cta");
  }
}
export class SmartPages {
  private bar?: HTMLElement;
  private undock?: () => void;
  private view?: MarkdownView;
  private path = "";
  private mode = "";
  private editor?: ReturnType<typeof scrollEditor>;
  private saved?: PageSettings;
  private stop?: () => void;
  private memory: Memory = { prefix: "", summary: "" };
  private memoryId = "";
  constructor(private z: ArcanoteAI) {}
  install() {
    const z = this.z,
      ws = z.app.workspace;
    addIcon(
      glyph,
      '<g transform="scale(4.16666)" stroke="currentColor" fill="none" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="' +
        scrollPath +
        '"/></g>',
    );
    z.register(() => removeIcon(glyph));
    this.editor = scrollEditor();
    // Obsidian can handle Mod+Enter before CodeMirror keymaps see the key.
    z.registerDomEvent(
      window,
      "keydown",
      (e) => {
        if (
          e.key !== "Enter" ||
          e.isComposing ||
          e.altKey ||
          e.shiftKey ||
          !(Platform.isMacOS || Platform.isIosApp ? e.metaKey : e.ctrlKey)
        )
          return;
        const v = this.view;
        if (
          !v ||
          v.getMode() !== "source" ||
          ws.getActiveViewOfType(MarkdownView) !== v ||
          !cm(v).hasFocus
        )
          return;
        e.preventDefault();
        e.stopImmediatePropagation();
        if (!e.repeat) this.send(v);
      },
      true,
    );
    z.registerEditorExtension(this.editor.extension);
    z.uiLanguage.command(() => ({
      id: "create-smart-note",
      name: t("New smart note", "新建智能笔记"),
      icon: glyph,
      callback: () => this.create(),
    }));
    z.uiLanguage.command(() => ({
      id: "send-smart-note",
      name: t("Send smart note", "发送智能笔记"),
      icon: glyph,
      checkCallback: (checking) => {
        if (!this.view || this.view.getMode() !== "source") return false;
        if (!checking) this.send(this.view);
        return true;
      },
    }));
    for (const smart of [true, false]) {
      z.uiLanguage.command(() => ({
        id: smart ? "convert-to-smart" : "convert-to-plain",
        name: smart
          ? t("Convert to smart note", "转为智能笔记")
          : t("Convert to plain note", "转为普通笔记"),
        icon: smart ? glyph : "file-text",
        checkCallback: (checking) => {
          const action = this.conversion();
          if (!action || action.smart !== smart) return false;
          if (!checking) action.run();
          return true;
        },
      }));
    }
    z.uiLanguage.ribbon(
      glyph,
      () => t("New smart note", "新建智能笔记"),
      () => this.create(),
    );
    z.registerEvent(
      ws.on("file-menu", (menu, f) => {
        if (f instanceof TFolder)
          menu.addItem((item) =>
            item
              .setTitle(t("New smart note", "新建智能笔记"))
              .setIcon(glyph)
              .onClick(() => this.create(f)),
          );
        else {
          const action = this.conversion();
          if (action && action.file === f)
            menu.addItem((item) => item.setTitle(action.title).setIcon(action.icon).onClick(action.run));
        }
      }),
    );
    const refresh = () => this.refresh();
    z.registerEvent(ws.on("file-open", refresh));
    z.registerEvent(ws.on("active-leaf-change", refresh));
    z.registerEvent(ws.on("layout-change", refresh));
    z.registerEvent(ws.on("editor-change", refresh));
    z.registerMarkdownPostProcessor((el, ctx) => {
      const v = z.app.workspace.getActiveViewOfType(MarkdownView);
      if (!v || v.file?.path !== ctx.sourcePath || v.getMode() !== "preview") return;
      const note = smartNote(v.getViewData());
      if (!note) return;
      const section = ctx.getSectionInfo(el);
      if (section) {
        const before = note.body.split("\n", section.lineStart);
        for (let i = before.length - 1; i >= 0; i--) {
          const marker = turnMarker(before[i]);
          if (!marker) continue;
          if (marker === "reply") el.addClass("sai-scroll-ink");
          break;
        }
      }
      readingPreview(el);
    });
    z.register(() => {
      this.saved?.close();
      this.detach();
    });
    ws.onLayoutReady(refresh);
  }
  conversion() {
    const z = this.z,
      ws = z.app.workspace,
      v = ws.getActiveViewOfType(MarkdownView);
    const file = v?.file;
    if (!v || !file || !/\.(md|markdown)$/i.test(file.path)) return;
    const raw = v.getViewData();
    // Do not nest a second page footer inside a private edition conversation.
    if (/<!-- z4:(smart|resume):[^>]+-->\s*$/.test(raw.slice(-100))) return;
    const smart = !noteFooter(raw)?.active;
    const title = smart
      ? t("Convert to smart note", "转为智能笔记")
      : t("Convert to plain note", "转为普通笔记");
    const run = () => {
      if (this.stop) {
        new Notice(t("Stop the active request first.", "请先停止或等待当前任务完成"));
        return;
      }
      z.panel?.close();
      void act(async () => {
        const check = () => {
          if (!z.active || ws.getActiveViewOfType(MarkdownView) !== v || v.file !== file)
            throw Error(t("Note changed. Try again.", "当前笔记已切换，请重新选择"));
        };
        check();
        if (v.getMode() === "preview") {
          const state = v.leaf.getViewState();
          await v.leaf.setViewState({
            ...state,
            state: { ...state.state, mode: "source", source: false },
          });
          check();
        }
        const editor = cm(v);
        if (!editor || editor.state.readOnly || editor.composing)
          throw Error(t("Finish typing and switch to edit mode.", "请先完成输入并切换到编辑模式"));
        const raw = editor.state.doc.toString(),
          footer = noteFooter(raw);
        if (!!footer?.active === smart)
          throw Error(t("Note type changed. Reopen the menu.", "笔记类型已变化，请重新打开菜单"));
        const next = convertNote(raw, smart);
        const end = footer?.start ?? raw.length;
        // A single suffix transaction keeps the native editor's undo history and selection.
        editor.dispatch({
          annotations: isolateHistory.of("full"),
          changes: { from: end, to: raw.length, insert: next.slice(end) },
          selection: { anchor: smart ? end : Math.min(end, editor.state.selection.main.head) },
          scrollIntoView: smart,
        });
        this.refresh();
        await v.save();
        if (ws.getActiveViewOfType(MarkdownView) === v && v.file === file) v.editor.focus();
        new Notice(smart ? smartTitle() : t("Plain note", "普通笔记"));
      });
    };
    return { file, smart, title, icon: smart ? glyph : "file-text", run };
  }
  create(folder?: TFolder) {
    const z = this.z;
    if (this.stop) {
      new Notice(t("Wait for the current request.", "请等待当前任务完成"));
      return;
    }
    z.panel?.close();
    void act(async () => {
      const { vault, workspace, fileManager } = z.app;
      const parent = folder ?? fileManager.getNewFileParent(workspace.getActiveFile()?.path ?? "");
      const dir = parent.isRoot() ? "" : parent.path + "/";
      const names = new Set(parent.children.map((f) => f.name.toLowerCase()));
      for (let i = 0; i <= names.size; i++) {
        const name = smartTitle() + (i ? " " + i : "") + ".md";
        if (names.has(name.toLowerCase())) continue;
        const file = await vault.create(dir + name, withSettings("", "new"));
        await workspace
          .getLeaf(false)
          .openFile(file, { active: true, state: { mode: "source", source: false } });
        this.refresh();
        this.view?.editor.focus();
        return;
      }
    });
  }
  private dock(v: MarkdownView, bar: HTMLElement) {
    bar.addClass("sai-scroll-dock");
    v.containerEl.addClass("sai-docked");
    const tools = () =>
      bar.classList.toggle(
        "sai-with-tools",
        !!(
          v.containerEl.ownerDocument.querySelector(".mobile-toolbar:not(.is-hidden, [hidden])") ||
          v.containerEl.querySelector(".cm-scroller.mod-toolbar-inset")
        ),
      );
    const controls = new MutationObserver(tools);
    controls.observe(v.containerEl.ownerDocument.body, { childList: true });
    for (const target of v.containerEl.ownerDocument.querySelectorAll(".mobile-toolbar, .cm-scroller"))
      controls.observe(target, { attributes: true, attributeFilter: ["class", "hidden"] });
    tools();
    v.contentEl.after(bar);
    const layout = () => {
      // Deduct space already reserved by a resized leaf or a non-floating navbar.
      const below = Math.max(0, window.innerHeight - v.containerEl.getBoundingClientRect().bottom);
      bar.style.setProperty("--sai-below", below + "px");
      this.z.fab?.layout();
    };
    const unfollow = followViewport(bar, layout);
    const observer = new ResizeObserver(layout);
    observer.observe(v.containerEl);
    observer.observe(v.contentEl);
    this.undock = () => {
      controls.disconnect();
      v.containerEl.removeClass("sai-docked");
      observer.disconnect();
      unfollow();
      this.z.fab?.layout();
    };
  }
  relabel() {
    this.refresh();
    const bar = this.bar,
      view = this.view;
    if (!bar || !view) return;
    if (view.getMode() === "source") this.editor?.relabel(cm(view));
    const [settings, source, send] = Array.from(bar.querySelectorAll("button"));
    settings.title = settings.ariaLabel = t("Smart note settings", "智能笔记设置");
    settings.querySelector("span")?.setText(t("Smart note", "智能笔记"));
    if (view.getMode() === "preview") source.setText(t("Edit", "编辑"));
    else {
      source.setText(this.editor?.isSource(cm(view)) ? t("Preview", "预览") : t("Source", "源码"));
      send.setText(this.stop ? t("Stop", "停止") : t("Send", "发送"));
    }
  }
  private detach() {
    this.stop?.();
    this.bar?.remove();
    this.view?.containerEl.removeClass("sai-scroll-page");
    this.undock?.();
    this.undock = undefined;
    this.bar = undefined;
    this.view = undefined;
    this.memoryId = "";
    this.memory = { prefix: "", summary: "" };
  }
  refresh() {
    const z = this.z;
    if (!z.active) return;
    const v = z.app.workspace.getActiveViewOfType(MarkdownView);
    const doc = v?.file && v.getMode() === "source" ? cm(v)?.state.doc : undefined;
    const tail = doc ? doc.sliceString(Math.max(0, doc.length - 90)) : v?.getViewData().slice(-90);
    if (!v?.file || !tail || !smartNote(tail)) {
      if (this.view) this.detach();
      return;
    }
    const mode = v.getMode();
    const id = noteFooter(tail)!.id;
    const selected = z.page(id)?.model;
    const model = z.profiles.find((p) => p.id === selected);
    const target = model ? label(model) : t("Choose model", "选择模型");
    if (this.bar && this.bar.dataset.target !== target) {
      this.bar.dataset.target = target;
      this.bar.title = target;
      if (!this.stop) this.bar.querySelector("small")?.setText(target);
    }
    if (this.view === v && this.path === v.file.path && this.mode === mode && this.bar?.isConnected)
      return;
    this.detach();
    this.view = v;
    this.path = v.file.path;
    this.mode = mode;
    v.containerEl.addClass("sai-scroll-page");
    const bar = (this.bar = createDiv());
    bar.className = "sai-scroll-bar";
    if (Platform.isMobile) this.dock(v, bar);
    else v.contentEl.before(bar);
    const settings = button(bar, "", () => this.configure(v));
    settings.ariaLabel = settings.title = settingsTitle();
    setIcon(settings, glyph);
    settings.createSpan({ text: smartTitle() });
    if (mode === "preview") {
      button(
        bar,
        t("Edit", "编辑"),
        () =>
          void act(async () => {
            const state = v.leaf.getViewState();
            await v.leaf.setViewState({
              ...state,
              state: { ...state.state, mode: "source", source: false },
            });
            this.refresh();
          }),
      );
      return;
    }
    const status = bar.createEl("small");
    status.setAttribute("role", "status");
    bar.dataset.target = target;
    bar.title = target;
    status.setText(target);
    const source = button(
      bar,
      this.editor?.isSource(cm(v)) ? t("Preview", "预览") : t("Source", "源码"),
      () => {
        source.setText(this.editor?.switchMode(cm(v)) ? t("Preview", "预览") : t("Source", "源码"));
      },
    );
    const send = button(bar, t("Send", "发送"), () => this.send(v));
    send.addClass("mod-cta");
    // Keep the editor focused until click so a tap cannot move the button mid-gesture.
    if (Platform.isMobile) send.onpointerdown = (e) => e.preventDefault();
  }
  private configure(v: MarkdownView) {
    const z = this.z;
    if (this.stop) return;
    const file = v.file,
      original = smartNote(v.getViewData());
    if (!original) return;
    this.saved = new PageSettings(z, original.id, async (value) => {
      const check = () => {
        if (
          !z.active ||
          this.view !== v ||
          v.file !== file ||
          smartNote(v.getViewData())?.id !== original.id
        )
          throw Error(t("Page changed. Reopen settings.", "当前页面已变化，请重新打开设置"));
      };
      check();
      const id = z.savePage(value);
      check();
      if (v.getMode() === "preview") {
        if (!file) throw Error(t("Note closed.", "笔记已关闭"));
        await z.app.vault.process(file, (raw) => {
          const note = smartNote(raw);
          if (note?.id !== original.id) throw Error(t("Note changed. Try again.", "笔记已变化，请重试"));
          return withSettings(note.body, id);
        });
      } else await this.write(v, id);
      this.refresh();
      new Notice(t("Settings saved", "已保存本页设置"));
    });
    this.saved.open();
  }
  private async write(v: MarkdownView, id: string, insert = "") {
    const editor = cm(v),
      note = smartNote(editor.state.doc.toString());
    if (!note || editor.state.readOnly)
      throw Error(t("Open an editable smart note.", "请在可编辑的智能笔记中重试"));
    const end = note.body.length;
    editor.dispatch({
      annotations: isolateHistory.of("full"),
      changes: { from: end, to: editor.state.doc.length, insert: withSettings(insert, id) },
      selection: {
        anchor: insert ? end + insert.length : Math.min(editor.state.selection.main.head, end),
      },
      scrollIntoView: !!insert,
    });
    await v.save();
  }
  private send(v: MarkdownView) {
    const z = this.z;
    if (this.stop) {
      this.stop();
      return;
    }
    const bar = this.bar,
      file = v.file;
    if (!bar || v.getMode() !== "source" || !file) return;
    const status = bar.querySelector("small")!,
      send = bar.querySelector("button.mod-cta")!;
    const note = smartNote(cm(v).state.doc.toString());
    if (!note?.body.trim()) {
      new Notice(t("Write a message first.", "请先输入内容。"));
      return;
    }
    const settings = z.page(note.id);
    if (!settings || !z.profiles.some((p) => p.id === settings.model)) {
      this.configure(v);
      return;
    }
    const controller = new AbortController();
    const stop = (this.stop = () => controller.abort());
    send.textContent = stopLabel();
    void act(async () => {
      let id = note.id;
      const check = () => {
        if (controller.signal.aborted || !z.active) throw Error(t("Stopped.", "已停止。"));
        const now =
          this.view === v &&
          v.file === file &&
          v.getMode() === "source" &&
          smartNote(cm(v).state.doc.toString());
        if (!now || now.body !== note.body || now.id !== id || cm(v).composing)
          throw Error(t("Note changed. Reply discarded.", "笔记已修改，本轮未写入。"));
      };
      check();
      if (id === "new") {
        id = z.savePage(settings);
        await this.write(v, id);
      } else await v.save();
      check();
      if (this.memoryId !== id) {
        this.memoryId = id;
        this.memory = { prefix: "", summary: "" };
      }
      const result = await replyToNote(
        note.body,
        settings.lines,
        this.memory,
        async (task, question, context) => {
          check();
          const answer = await z.ask(
            settings.model,
            noteMessages(settings.role, settings.preset, task, question, context),
            controller.signal,
          );
          check();
          return answer;
        },
        (phase) => (status.textContent = phase),
      );
      check();
      await this.write(v, id, appendReply(result));
      if (this.view === v) v.editor.focus();
    }).finally(() => {
      if (this.stop === stop) this.stop = undefined;
      send.textContent = sendLabel();
      status.textContent = bar.dataset.target ?? "";
    });
  }
}
