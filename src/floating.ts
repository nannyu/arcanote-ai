import { t } from "./i18n";
import { App, setIcon } from "obsidian";

type Prefs = { enabled: boolean; left: boolean; y: number };
const initial: Prefs = { enabled: true, left: false, y: 1 };
const clamp = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, n));

export class Floating {
  private button = document.createElement("button");
  private prefs: Prefs;
  private drag?: { pointer: number; x: number; y: number; dx: number; dy: number; moved: boolean };
  private ignoreUntil = 0;
  private frame = 0;
  get enabled() {
    return this.prefs.enabled;
  }
  relabel() {
    this.button.ariaLabel = t("Open AI assistant", "打开 AI 助手");
  }
  constructor(
    private app: App,
    open: () => void,
    private readonly key: string,
  ) {
    this.prefs = { ...initial, ...app.loadLocalStorage(key) };
    const b = this.button;
    b.className = "sai-fab";
    b.type = "button";
    b.ariaLabel = t("Open AI assistant", "打开 AI 助手");
    setIcon(b, "sparkles");
    b.onpointerdown = (e) => {
      if (!e.isPrimary || e.button !== 0) return;
      const rect = b.getBoundingClientRect();
      this.ignoreUntil = 0;
      this.drag = {
        pointer: e.pointerId,
        x: e.clientX,
        y: e.clientY,
        dx: e.clientX - rect.left,
        dy: e.clientY - rect.top,
        moved: false,
      };
      b.setPointerCapture(e.pointerId);
      e.stopPropagation();
    };
    b.onpointermove = (e) => {
      const drag = this.drag;
      if (!drag || drag.pointer !== e.pointerId) return;
      if (!drag.moved && Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < 7) return;
      drag.moved = true;
      const { minX, maxX, minY, maxY } = this.bounds();
      this.move(clamp(e.clientX - drag.dx, minX, maxX), clamp(e.clientY - drag.dy, minY, maxY));
    };
    b.onpointerup = (e) => {
      const d = this.drag;
      if (!d || d.pointer !== e.pointerId) return;
      this.drag = undefined;
      if (!d.moved) return;
      this.ignoreUntil = Date.now() + 550;
      const { minX, maxX, minY, maxY } = this.bounds();
      this.save({
        enabled: true,
        left: e.clientX - d.dx < (minX + maxX) / 2,
        y: clamp((e.clientY - d.dy - minY) / Math.max(1, maxY - minY), 0, 1),
      });
    };
    b.onpointercancel = b.onlostpointercapture = () => {
      if (this.drag) {
        this.drag = undefined;
        this.layout();
      }
    };
    b.oncontextmenu = (e) => e.preventDefault();
    b.onclick = (e) => {
      e.stopPropagation();
      if (Date.now() >= this.ignoreUntil) open();
    };
    document.body.append(b);
    window.addEventListener("resize", this.schedule);
    window.visualViewport?.addEventListener("resize", this.schedule);
    window.visualViewport?.addEventListener("scroll", this.schedule);
    this.layout();
  }
  private bounds() {
    const v = window.visualViewport,
      x = v?.offsetLeft ?? 0,
      y = v?.offsetTop ?? 0;
    const w = v?.width ?? innerWidth,
      h = v?.height ?? innerHeight;
    const safe = getComputedStyle(this.button);
    const inset = (side: string) => parseFloat(safe.getPropertyValue("--sai-" + side)) || 0;
    const minX = x + 12 + inset("left"),
      minY = y + 60 + inset("top");
    const maxX = Math.max(minX, x + w - 60 - inset("right"));
    const dock = document.querySelector(".sai-scroll-dock")?.getBoundingClientRect();
    const maxY = Math.min(y + h - 128 - inset("bottom"), dock?.height ? dock.top - 60 : Infinity);
    return { minX, minY, maxX, maxY };
  }
  private move(x: number, y: number) {
    this.button.style.transform = "translate3d(" + Math.round(x) + "px," + Math.round(y) + "px,0)";
  }
  private schedule = () => {
    if (!this.frame)
      this.frame = requestAnimationFrame(() => {
        this.frame = 0;
        this.layout();
      });
  };
  layout() {
    const { minX, maxX, minY, maxY } = this.bounds();
    this.button.hidden = !this.enabled || maxY < minY;
    this.move(this.prefs.left ? minX : maxX, minY + this.prefs.y * (maxY - minY));
  }
  private save(prefs: Prefs) {
    this.prefs = prefs;
    this.app.saveLocalStorage(this.key, prefs);
    this.layout();
  }
  enable(enabled: boolean) {
    this.save({ ...this.prefs, enabled });
  }
  reset() {
    this.save({ ...initial });
  }
  destroy() {
    cancelAnimationFrame(this.frame);
    window.removeEventListener("resize", this.schedule);
    window.visualViewport?.removeEventListener("resize", this.schedule);
    window.visualViewport?.removeEventListener("scroll", this.schedule);
    this.button.remove();
  }
}
