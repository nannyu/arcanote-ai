import { t } from "./i18n";
import DOMPurify from "dompurify";

// Keep the policy ahead of all supplied markup, including styles in a document head.
// The frame gets neither scripts nor same-origin privileges. Links belong in Markdown.
export function isolatedPage(html: string) {
  const clean = DOMPurify.sanitize(html, {
    WHOLE_DOCUMENT: true,
    RETURN_DOM: true,
    USE_PROFILES: { html: true, svg: true },
    FORBID_TAGS: [
      "form",
      "meta",
      "base",
      "link",
      "iframe",
      "object",
      "embed",
      "foreignObject",
      "animate",
      "set",
    ],
    FORBID_ATTR: ["href", "xlink:href", "action", "formaction", "target", "srcset", "ping", "autofocus"],
  });
  if (!clean) return t("Preview unavailable. Switch to source.", "HTML 无法预览，请切换到源码。");
  for (const img of clean.querySelectorAll("img[src]")) {
    if (!/^data:image\//i.test(img.getAttribute("src")!)) img.replaceWith(img.getAttribute("alt") || "");
  }
  const policy =
    "default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:; base-uri 'none'; form-action 'none'";
  return (
    '<!doctype html><meta http-equiv="Content-Security-Policy" content="' +
    policy +
    '"><style>body{font:14px/1.55 system-ui;overflow-wrap:anywhere}img,svg{max-width:100%}summary{cursor:pointer}</style>' +
    clean.outerHTML
  );
}
