import { Notice } from "obsidian";
import { t } from "./i18n";
export function button(parent: HTMLElement, text: string, run: () => void) {
  const b = parent.createEl("button", { text, type: "button" });
  b.onclick = run;
  return b;
}
export function notify(e: unknown) {
  new Notice(e instanceof Error ? e.message : String(e));
}
export async function act(run: () => Promise<unknown>) {
  try {
    await run();
  } catch (e) {
    notify(e);
  }
}
export const sendLabel = () => t("Send", "发送");
export const stopLabel = () => t("Stop", "停止");
