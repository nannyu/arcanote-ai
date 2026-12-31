let chinese = false;
export function language(locale: string) {
  chinese = /^zh(?:[-_]|$)/i.test(locale);
}
export function t(en: string, zh: string) {
  return chinese ? zh : en;
}
import type { Command, Plugin } from "obsidian";

export type Preference = "auto" | "zh" | "en";

export function resolveLanguage(choice: unknown, system: string): "zh" | "en" {
  if (choice === "zh" || choice === "en") return choice;
  return /^zh(?:[-_]|$)/i.test(system) ? "zh" : "en";
}

export class InterfaceLanguage {
  choice: Preference = "auto";
  private locale?: string;
  private labels: (() => void)[] = [];
  private readonly key: string;
  private visible?: { root: HTMLElement; redraw: () => void };
  constructor(
    private plugin: Plugin,
    key: string,
  ) {
    this.key = key + "-ui-language";
  }
  start(changed: () => void) {
    const value: unknown = this.plugin.app.loadLocalStorage(this.key);
    this.choice = value === "zh" || value === "en" ? value : "auto";
    this.apply();
    this.plugin.registerDomEvent(window, "languagechange", () => {
      if (this.choice === "auto" && this.apply()) {
        changed();
        if (this.visible?.root.isConnected) this.visible.redraw();
      }
    });
  }
  private apply() {
    const next = resolveLanguage(this.choice, navigator.language || navigator.languages?.[0] || "en");
    if (this.locale === next) return false;
    this.locale = next;
    language(next);
    for (const refresh of this.labels) refresh();
    return true;
  }
  select(value: string) {
    if (value !== "auto" && value !== "zh" && value !== "en") return false;
    this.plugin.app.saveLocalStorage(this.key, value);
    this.choice = value;
    return this.apply();
  }
  command(make: () => Command) {
    const spec = make();
    const registered = this.plugin.addCommand(spec) ?? spec;
    this.labels.push(() => {
      registered.name = make().name;
    });
  }
  ribbon(icon: string, name: () => string, click: () => void) {
    const el = this.plugin.addRibbonIcon(icon, name(), click);
    this.labels.push(() => el?.setAttribute("aria-label", name()));
  }
  setting(root: HTMLElement, redraw: () => void) {
    const label = root.createEl("label", { cls: "sai-interface-language" });
    this.visible = { root: label, redraw };
    const title = t("Interface language", "界面语言");
    label.createSpan({ text: title });
    const select = label.createEl("select");
    select.ariaLabel = title;
    select.createEl("option", { value: "auto", text: t("Follow system", "跟随系统") });
    select.createEl("option", { value: "zh", text: "简体中文" });
    select.createEl("option", { value: "en", text: "English" });
    select.value = this.choice;
    select.onchange = () => {
      if (this.select(select.value)) redraw();
    };
  }
}
