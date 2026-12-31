import { t } from "./i18n";
import { Modal, Platform, setIcon } from "obsidian";

export function mobileHeader(modal: Modal) {
  if (!Platform.isMobile || modal.modalEl.classList.contains("sai-mobile-header")) return;
  const header = modal.titleEl.parentElement;
  if (!header) return;
  const close = header.createEl("button", { type: "button", cls: "sai-close" });
  close.setAttribute("aria-label", t("Close", "关闭"));
  setIcon(close, "x");
  // Keep the header's drag-to-dismiss gesture from taking over a button tap.
  close.onpointerdown = (e) => e.stopPropagation();
  close.ontouchstart = (e) => e.stopPropagation();
  close.onclick = (e) => {
    e.stopPropagation();
    modal.close();
  };
  modal.modalEl.parentElement?.closest(".modal-container")?.classList.add("sai-header-container");
  modal.modalEl.addClass("sai-mobile-header");
}
