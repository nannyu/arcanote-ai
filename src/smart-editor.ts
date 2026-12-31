import { t } from "./i18n";
import { EditorState, StateEffect, StateField, EditorSelection, type Range } from "@codemirror/state";
import { Decoration, EditorView, WidgetType, type DecorationSet } from "@codemirror/view";
import MarkdownIt from "markdown-it";
import { isolatedPage } from "./isolatedPage";
import { noteFooter, turnMarker } from "./smartNote";

const md = new MarkdownIt({ html: false, breaks: true }).disable("image");
function example(language: string, source: string) {
  const frame = document.createElement("iframe");
  frame.className = "sai-scroll-preview";
  frame.title = language.toUpperCase() + t(" preview", " 预览");
  if (
    source.length < 280 &&
    source.split("\n").length < 5 &&
    !/<(?:svg|canvas|table|img|body)\b/i.test(source)
  )
    frame.classList.add("is-short");
  frame.setAttribute("sandbox", "");
  frame.referrerPolicy = "no-referrer";
  frame.srcdoc = isolatedPage(language === "md" || language === "markdown" ? md.render(source) : source);
  return frame;
}
export function readingPreview(el: HTMLElement) {
  for (const code of el.querySelectorAll("pre > code")) {
    const lang = code.className.match(/\blanguage-(html|svg|md|markdown)\b/)?.[1];
    if (lang && code.textContent && code.textContent.length <= 160000)
      code.parentElement?.replaceWith(example(lang, code.textContent));
  }
}

// Obsidian owns the CodeMirror instances. Resolve both modules from the host at runtime.
export function scrollEditor() {
  const toggle = StateEffect.define<boolean>();
  class Stamp extends WidgetType {
    constructor(
      readonly label: string,
      readonly source?: string,
    ) {
      super();
    }
    eq(other: Stamp) {
      return this.label === other.label && this.source === other.source;
    }
    toDOM() {
      if (this.source !== undefined) return example(this.label, this.source);
      const el = document.createElement("span");
      el.className = "sai-scroll-rule";
      el.textContent = this.label;
      return el;
    }
  }
  function decorate(state: EditorState, source: boolean) {
    const doc = state.doc;
    const tail = doc.sliceString(Math.max(0, doc.length - 90));
    const note = noteFooter(tail);
    if (!note) return { source: false, end: -1, marks: Decoration.none };
    const end = doc.length - tail.length + note.start;
    if (!note.active) source = false;
    const ranges: Range<Decoration>[] = [Decoration.replace({}).range(end, doc.length)];
    let reply = false;
    let fence: { start: number; marker: string; language: string } | undefined;
    const last = source ? 0 : doc.lineAt(end).number;
    for (let n = 1; n <= last; n++) {
      const line = doc.line(n);
      const marker = turnMarker(line.text);
      if (marker) {
        reply = marker === "reply";
        fence = undefined;
        ranges.push(
          Decoration.replace({
            widget: new Stamp(reply ? t("Reply", "回信") : t("Continue", "续写")),
          }).range(line.from, line.to),
        );
        continue;
      }
      if (!note.active) continue;
      if (fence) {
        const close = line.text.match(/^ {0,3}(`{3,}|~{3,})\s*$/);
        if (!close?.[1].startsWith(fence.marker)) continue;
        const from = doc.line(fence.start).from;
        if (
          /^(html|svg|md|markdown)$/.test(fence.language) &&
          line.to - from <= 160000 &&
          n > fence.start + 1
        ) {
          const text = doc.sliceString(doc.line(fence.start + 1).from, line.from - 1);
          ranges.push(
            Decoration.replace({ widget: new Stamp(fence.language, text), block: true }).range(
              from,
              line.to,
            ),
          );
        }
        fence = undefined;
        continue;
      }
      const open = line.text.match(/^ {0,3}(`{3,}|~{3,})(.*)$/);
      if (open) fence = { start: n, marker: open[1], language: open[2].trim().toLowerCase() };
      else if (reply) ranges.push(Decoration.line({ class: "sai-scroll-ink" }).range(line.from));
    }
    return { source, end, marks: Decoration.set(ranges, true) };
  }
  const field = StateField.define<{ source: boolean; end: number; marks: DecorationSet }>({
    create: (state) => decorate(state, false),
    update(value, tr) {
      const effect = tr.effects.find((e) => e.is(toggle));
      if (!effect && !tr.docChanged) return value;
      return decorate(tr.state, effect ? effect.value : value.source);
    },
    provide: (f) => [
      EditorView.decorations.from(f, (v) => v.marks),
      EditorView.atomicRanges.of((v) => v.state.field(f).marks),
    ],
  });
  const guard = EditorState.transactionFilter.of((tr) => {
    const { end, source } = tr.startState.field(field);
    if (end < 0) return tr;
    // The hidden trailing reference belongs to the file, not to the editable selection.
    if (tr.docChanged && (tr.isUserEvent("delete") || tr.isUserEvent("input"))) {
      let unsafe = false;
      tr.changes.iterChangedRanges((from, to) => {
        if (to > end) unsafe = true;
        if (!source && tr.startState.selection.main.empty) {
          const doc = tr.startState.doc;
          for (let n = doc.lineAt(from).number; n <= doc.lineAt(to).number; n++) {
            const text = doc.line(n).text;
            if (turnMarker(text)) unsafe = true;
          }
        }
      });
      if (unsafe) return [];
    }
    if (!tr.docChanged && tr.selection?.ranges.some((r) => r.to > end)) {
      return [
        tr,
        {
          selection: EditorSelection.create(
            tr.selection.ranges.map((r) =>
              EditorSelection.range(Math.min(end, r.anchor), Math.min(end, r.head)),
            ),
            tr.selection.mainIndex,
          ),
        },
      ];
    }
    return tr;
  });
  return {
    extension: [field, guard],
    switchMode(view: EditorView) {
      const source = !view.state.field(field).source;
      view.dispatch({ effects: toggle.of(source) });
      view.focus();
      return source;
    },
    relabel(view: EditorView) {
      const state = view.state.field(field, false);
      if (state) view.dispatch({ effects: toggle.of(state.source) });
    },
    isSource: (view: EditorView) => view.state.field(field, false)?.source ?? false,
  };
}
