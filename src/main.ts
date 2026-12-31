import { prepareDesktop, AgentRuntime, programs, type Hooks } from "./agents";
import { agentSettings } from "./agent-ui";
import {
  Plugin,
  Platform,
  FileSystemAdapter,
  PluginSettingTab,
  Setting,
  requestUrl,
  MarkdownView,
  Notice,
} from "obsidian";
import { InterfaceLanguage, t } from "./i18n";
import { Floating } from "./floating";
import { SmartPages } from "./smart";
import { meter, Chats } from "./workbench";
import { Assistant, type Session, editSelection } from "./assistant";
import {
  complete,
  endpoints,
  label,
  normalizeBase,
  modelName,
  type Profile,
  type Message,
} from "./model";
import { notify } from "./ui";
import type { SmartSettings } from "./smartNote";

export default class ArcanoteAI extends Plugin {
  storagePrefix = "arcanote-ai";
  uiLanguage!: InterfaceLanguage;
  secretKey(id: string) {
    return this.storagePrefix + "-" + id;
  }
  refreshLanguage() {
    this.fab?.relabel();
    this.pages?.relabel();
  }
  active = false;
  probe?: AbortController;
  runtime = new AgentRuntime();
  private runs = new Set<AgentRuntime>();
  profiles: Profile[] = [];
  fab!: Floating;
  panel?: Assistant;
  editDialog?: HTMLDialogElement;
  tabs!: Chats<Session>;
  get session() {
    return (
      this.tabs.current?.value ?? {
        model: this.profiles[0]?.id ?? "",
        history: [],
        draft: "",
      }
    );
  }
  pages!: SmartPages;
  async onload() {
    if (Platform.isDesktopApp) await prepareDesktop(Platform);
    // Reuse the original vault namespace in place, including secret references.
    const hasData = (prefix: string) =>
      ["profiles", "chats", "ui-language", "floating"].some(
        (key) => this.app.loadLocalStorage(prefix + "-" + key) != null,
      );
    this.storagePrefix = !hasData("arcanote-ai") && hasData("scroll-ai") ? "scroll-ai" : "arcanote-ai";
    this.uiLanguage = new InterfaceLanguage(this, this.storagePrefix);
    this.uiLanguage.start(() => this.refreshLanguage());
    this.active = true;
    this.tabs = new Chats(this.app, this.storagePrefix + "-chats");
    const stored: Profile[] =
      (this.app.loadLocalStorage(this.storagePrefix + "-profiles") as Profile[] | null) ?? [];
    this.profiles = stored.filter(
      (p) => !p.agent || (Platform.isDesktopApp && Object.hasOwn(programs, p.agent.kind)),
    );
    this.addSettingTab(new Settings(this));
    const open = () => {
      if (!this.active || this.panel) return;
      this.panel = new Assistant(this, this.app.workspace.getActiveViewOfType(MarkdownView));
      this.panel.open();
    };
    const title = () => t("Open AI assistant", "打开 AI 助手");
    this.uiLanguage.command(() => ({ id: "assistant", name: title(), callback: open }));
    this.uiLanguage.command(() => ({
      id: "ask-selection",
      name: t("Ask about selection", "询问选中文字"),
      editorCheckCallback: (checking, editor) => {
        if (!editor.somethingSelected()) return false;
        if (!checking) open();
        return true;
      },
    }));
    this.uiLanguage.command(() => ({
      id: "edit-selection",
      name: t("Edit selection with AI", "AI 改写选区"),
      editorCheckCallback: (checking, editor) => {
        if (!editor.somethingSelected()) return false;
        if (!checking) editSelection(this, this.session.model);
        return true;
      },
    }));
    this.uiLanguage.ribbon("sparkles", title, open);
    this.fab = new Floating(this.app, open, this.storagePrefix + "-floating");
    this.pages = new SmartPages(this);
    this.pages.install();
  }
  onunload() {
    this.active = false;
    this.probe?.abort();
    this.runtime.stop();
    for (const run of this.runs) run.stop();
    this.editDialog?.close();
    this.panel?.close();
    this.fab?.destroy();
  }
  setProfiles(next: Profile[]) {
    this.runtime.stop();
    this.app.saveLocalStorage(this.storagePrefix + "-profiles", next);
    this.profiles = next;
    this.pages?.refresh();
  }
  defaults(): SmartSettings {
    return {
      role: "",
      model: this.profiles[0]?.id ?? "",
      preset: "",
      lines: "auto",
    };
  }
  page(id: string): SmartSettings | null {
    return id === "new"
      ? this.defaults()
      : ((this.app.loadLocalStorage("arcanote-ai-page-" + id) ??
          this.app.loadLocalStorage("scroll-ai-page-" + id) ??
          null) as SmartSettings | null);
  }
  savePage(value: SmartSettings) {
    const id = crypto.randomUUID();
    this.app.saveLocalStorage(this.storagePrefix + "-page-" + id, value);
    return id;
  }
  profile(id: string) {
    const p = this.profiles.find((row) => row.id === id);
    if (!p)
      throw Error(
        t(
          "Choose a model in Settings → Arcanote AI, then select it for this note.",
          "请在设置 → Arcanote AI 添加模型，再为本页选择模型。",
        ),
      );
    return p;
  }
  async ask(id: string, messages: Message[], signal: AbortSignal, chat?: Hooks & { vault: boolean }) {
    const p = this.profile(id);
    if (p.agent) {
      if (!Platform.isDesktopApp)
        throw Error(t("Desktop CLI unavailable on mobile.", "本机 CLI 仅在桌面版可用。"));
      const adapter = this.app.vault.adapter;
      let workspace: string | undefined;
      if (chat?.vault) {
        if (!(adapter instanceof FileSystemAdapter))
          throw Error(t("A local vault is required.", "需要本地文件仓库。"));
        workspace = adapter.getBasePath();
      }
      const run = chat ? this.runtime : new AgentRuntime();
      this.runs.add(run);
      try {
        return await run.run(
          {
            ...chat,
            agent: p.agent,
            workspace,
            model: p.model,
            signal,
            record: meter(this.app, this.storagePrefix, id, t).record,
          },
          messages,
          chat ? this.tabs.id : undefined,
        );
      } finally {
        this.runs.delete(run);
      }
    }
    return complete(
      requestUrl,
      p,
      p.keyed ? this.app.secretStorage.getSecret(this.secretKey(p.id)) : null,
      messages,
      signal,
      undefined,
      meter(this.app, this.storagePrefix, id, t).record,
    );
  }
}

class Settings extends PluginSettingTab {
  constructor(private pluginRef: ArcanoteAI) {
    super(pluginRef.app, pluginRef);
  }
  hide() {
    this.pluginRef.probe?.abort();
  }
  getSettingDefinitions(): import("obsidian").SettingDefinitionItem[] {
    return [
      {
        name: t("Models and assistant", "模型与助手"),
        aliases: ["Agent", "AI", "Language", "语言", "悬浮助手"],
        render: (setting) => {
          const host = setting.settingEl;
          host.empty();
          host.addClass("sai-preferences");
          this.draw(host.createDiv());
        },
      },
    ];
  }
  display() {
    this.draw(this.containerEl);
  }
  private draw(root: HTMLElement) {
    const z = this.pluginRef;
    root.empty();
    z.probe?.abort();
    z.uiLanguage.setting(root, () => {
      z.refreshLanguage();
      this.draw(root);
    });
    new Setting(root)
      .setName(t("Floating assistant", "悬浮助手"))
      .setDesc(t("Drag to move it to either edge.", "拖动可吸附到左右两侧。"))
      .addToggle((c) => c.setValue(z.fab.enabled).onChange((v) => z.fab.enable(v)))
      .addButton((b) =>
        b.setButtonText(t("Reset", "重置")).onClick(() => {
          z.fab.reset();
          this.draw(root);
        }),
      );
    new Setting(root).setName(t("Models on this device", "本机模型")).setHeading();
    root.createEl("p", {
      text: t(
        "Requests go directly to the chosen service. It receives the text you send and may charge for usage. Keys use Obsidian secret storage.",
        "请求直达所选服务。服务商会收到发送的内容，可能按量计费。密钥由 Obsidian 密钥存储管理。",
      ),
    });
    for (const [i, p] of z.profiles.entries()) {
      const desc = p.agent?.executable || p.base;
      const row = new Setting(root).setName(p.agent ? label(p) : p.model).setDesc(desc);
      if (!i) row.setDesc(t("Default · ", "默认 · ") + desc);
      else
        row.addButton((b) =>
          b.setButtonText(t("Make default", "设为默认")).onClick(() => {
            z.setProfiles([p, ...z.profiles.filter((q) => q !== p)]);
            this.draw(root);
          }),
        );
      row.addButton((b) => {
        let confirm = false;
        b.setButtonText(t("Remove", "移除")).onClick(() => {
          if (!confirm) {
            confirm = true;
            if (typeof b.setDestructive === "function") b.setDestructive();
            else b.buttonEl.addClass("mod-warning");
            b.setButtonText(
              p.agent ? t("Remove agent", "移除 Agent") : t("Remove and clear key", "移除并清空密钥"),
            );
            return;
          }
          if (p.keyed) this.app.secretStorage.setSecret(z.secretKey(p.id), "");
          z.setProfiles(z.profiles.filter((q) => q !== p));
          this.draw(root);
        });
      });
    }
    if (Platform.isDesktopApp) agentSettings(root, z, () => this.draw(root));
    new Setting(root).setName(t("Add model", "添加模型")).setHeading();
    const form = root.createDiv({ cls: "sai-scroll-form" });
    const select = form.createEl("label", { text: t("Provider", "供应商") }).createEl("select");
    for (const value of Object.keys(endpoints)) select.createEl("option", { text: value, value });
    const input = (name: string, placeholder: string, type = "text") =>
      form.createEl("label", { text: name }).createEl("input", { type, placeholder });
    const base = input(t("API base URL", "API 基础地址"), "https://example.com/v1");
    const model = input(
      t("Model ID", "模型 ID"),
      t("Exact name from provider", "填写供应商提供的模型名称"),
    );
    const key = input(
      t("API key", "API 密钥"),
      t("Leave blank for local models", "本地模型可留空"),
      "password",
    );
    key.autocomplete = "off";
    base.value = endpoints.OpenAI;
    select.onchange = () => {
      base.value = endpoints[select.value as keyof typeof endpoints];
      key.value = "";
      model.value = "";
    };
    base.oninput = () => {
      key.value = "";
    };
    const add = form.createEl("button", {
      cls: "mod-cta",
      text: t("Save model", "保存模型"),
    });
    add.onclick = () => {
      try {
        const p = {
          id: crypto.randomUUID(),
          model: modelName(model.value),
          base: normalizeBase(base.value),
          keyed: !!key.value.trim(),
        };
        if (z.profiles.some((q) => q.model === p.model && q.base === p.base))
          throw Error(
            t(
              "Already added. Remove the existing entry before replacing it.",
              "模型已存在，请先移除原配置再替换。",
            ),
          );
        if (p.keyed) this.app.secretStorage.setSecret(z.secretKey(p.id), key.value.trim());
        z.setProfiles([...z.profiles, p]);
        key.value = "";
        this.draw(root);
        new Notice(label(p));
      } catch (e) {
        notify(e);
      }
    };
  }
}
