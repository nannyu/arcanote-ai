// Obsidian can move a modal into a separate native sheet with its own viewport.
export function followViewport(modal: HTMLElement, onResize: () => void) {
  let view: Window | null = null;
  let frame = 0;
  const resize = () => {
    if (!view || frame) return;
    frame = view.requestAnimationFrame(() => {
      frame = 0;
      if (!view) return;
      const viewport = view.visualViewport;
      modal.style.setProperty("--sai-viewport", Math.floor(viewport?.height || view.innerHeight) + "px");
      modal.style.setProperty("--sai-offset", Math.max(0, viewport?.offsetTop || 0) + "px");
      onResize();
    });
  };
  const detach = () => {
    view?.cancelAnimationFrame(frame);
    frame = 0;
    view?.visualViewport?.removeEventListener("resize", resize);
    view?.visualViewport?.removeEventListener("scroll", resize);
    view?.removeEventListener("resize", resize);
  };
  const connect = () => {
    const current = modal.ownerDocument.defaultView;
    if (current !== view) {
      detach();
      view = current;
      view?.visualViewport?.addEventListener("resize", resize);
      view?.visualViewport?.addEventListener("scroll", resize);
      view?.addEventListener("resize", resize);
    }
    resize();
  };
  modal.addEventListener("focusin", connect);
  connect();
  return () => {
    detach();
    modal.removeEventListener("focusin", connect);
    view = null;
  };
}
