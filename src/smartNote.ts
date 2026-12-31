import { t } from "./i18n";
// Shared 24-unit scroll outline and small diamond seal.
export const scrollPath =
  "M5 3h14a3 3 0 0 1 3 3v2h-4M5 3a3 3 0 0 0-3 3v2h5M5 3c1.5 0 2 1.3 2 3v10m11 2V6c0-1.7.4-3 1-3M3 16h10v2a2.5 2.5 0 0 0 5 0M3 16v2a3 3 0 0 0 3 3h9.5M12 6.8l2 3-2 3-2-3z";
export type SmartSettings = { role: string; model: string; preset: string; lines: "auto" | number };
export const REPLY = "<!-- arcanote-ai:reply -->";
export const WRITE = "<!-- arcanote-ai:write -->";
export function turnMarker(line: string) {
  if (line === REPLY || line === "<!-- scroll-ai:reply -->") return "reply";
  if (line === WRITE || line === "<!-- scroll-ai:write -->") return "write";
  return null;
}
export const withSettings = (body: string, id: string, active = true) =>
  body + "\n<!-- arcanote-ai:" + (active ? "smart" : "resume") + ":" + id + " -->\n";

// Only the file suffix determines the type. Never rewrite a marker quoted in the body.
export function noteFooter(raw: string) {
  const match =
    /\r?\n<!-- (?:arcanote-ai|scroll-ai):(smart|resume):(new|[a-f0-9-]{36}) -->[ \t]*(?:\r?\n)?$/.exec(
      raw.slice(-90),
    );
  if (!match) return null;
  return { active: match[1] === "smart", id: match[2], start: raw.length - match[0].length };
}

export function noteContent(raw: string) {
  const footer = noteFooter(raw);
  return (
    footer && {
      active: footer.active,
      id: footer.id,
      body: raw.slice(0, footer.start).replace(/\r\n?/g, "\n"),
    }
  );
}

export function smartNote(raw: string) {
  const note = noteContent(raw);
  return note?.active ? { body: note.body, id: note.id } : null;
}

export function convertNote(raw: string, smart: boolean) {
  const footer = noteFooter(raw);
  if (smart === !!footer?.active) return raw;
  if (!footer) return withSettings(raw, "new");
  const body = raw.slice(0, footer.start);
  // An untouched round trip through smart mode leaves no metadata whatsoever.
  if (!smart && footer.id === "new") return body;
  return body + raw.slice(footer.start).replace(/:(smart|resume):/, smart ? ":smart:" : ":resume:");
}

export function appendReply(answer: string) {
  if (
    !answer.trim() ||
    answer.length > 160000 ||
    answer.includes("\0") ||
    answer.replace(/\r\n?/g, "\n").trimEnd().split("\n").some(turnMarker)
  ) {
    throw Error(
      t(
        "Empty, oversized or reserved content. Reply discarded.",
        "回复为空、过长或包含保留标记，本轮没有写入。",
      ),
    );
  }
  return "\n" + REPLY + "\n" + answer.replace(/\r\n?/g, "\n").trimEnd() + "\n" + WRITE + "\n";
}

type Task = "summary" | "reply";
export type Ask = (task: Task, text: string, note: string) => Promise<string>;
export type Memory = { prefix: string; summary: string };
const WINDOW = 36000;
const MAX_CHUNK = 32000;

// Markers are structural. They don't spend lines in the user's window.
function transcript(body: string) {
  const rows: string[] = [];
  const roles: string[] = [];
  let role: string = "User",
    start = 0;
  for (const line of body.split("\n")) {
    const marker = turnMarker(line);
    if (marker) {
      if ((marker === "write") !== (role === "Assistant"))
        throw Error(
          t("Check the conversation markers in source mode.", "对话标记不完整，请在源码模式检查。"),
        );
      role = marker === "write" ? "User" : "Assistant";
      start = rows.length;
    } else {
      rows.push(line);
      roles.push(role);
    }
  }
  if (role !== "User")
    throw Error(
      t(
        "Missing user section. Check the markers in source mode.",
        "缺少用户段，请在源码模式检查对话标记。",
      ),
    );
  while (rows.length > start && !rows.at(-1)!.trim()) rows.pop();
  if (rows.length === start)
    throw Error(t("Write a message at the end of the note.", "请在页末写下本轮内容。"));
  const format = (from: number, to: number) => {
    const parts: string[] = [];
    for (let i = from; i < to; i++) {
      if (i === from || roles[i] !== roles[i - 1]) parts.push("【" + roles[i] + "】");
      parts.push(rows[i]);
    }
    return parts.join("\n");
  };
  return { rows, start, format };
}

export async function replyToNote(
  body: string,
  lines: SmartSettings["lines"],
  memory: Memory,
  ask: Ask,
  status: (message: string) => void,
) {
  if (body.length > 2000000)
    throw Error(
      t("Split notes larger than two million characters.", "单次整理最多支持 200 万字符，请拆分笔记。"),
    );
  const { rows, start, format } = transcript(body);
  const count = rows.length;
  let keep = lines === "auto" ? count : Math.min(lines, count);
  if (lines === "auto") {
    let max = 0,
      size = 0;
    while (max < Math.min(10000, count) && (size += rows[count - max - 1].length + 8) <= WINDOW) max++;
    if (!max) throw Error(t("Split the last line before sending.", "最后一行过长，请分行后发送。"));
    keep = Math.min(max, 80);
  } else if (!Number.isInteger(lines) || lines < 1 || lines > 10000) {
    throw Error(t("Choose 1–10000 lines.", "请指定 1 到 10000 行。"));
  }
  const cut = count - keep;
  const recent = format(cut, count);
  if (recent.length > WINDOW)
    throw Error(
      t(
        "Over 36,000 characters. Keep fewer lines or split long lines.",
        "最近原文超过 36000 字符，请减少保留行数或将长行拆开。",
      ),
    );
  const older = format(0, cut);
  if (older !== memory.prefix && !older.startsWith(memory.prefix + "\n")) {
    memory.prefix = "";
    memory.summary = "";
  }
  // Cache only an exact prefix of this editor snapshot. A changed historical
  // character invalidates the corresponding memory, including edited replies.
  while (memory.prefix.length < older.length) {
    status(t("Summarizing earlier lines…", "正在整理早期记忆…"));
    const offset = memory.prefix.length;
    let end = Math.min(older.length, offset + MAX_CHUNK);
    if (end < older.length && /[\uD800-\uDBFF]/.test(older[end - 1])) end--;
    const summary = await ask(
      "summary",
      "Update the summary.",
      "Previous summary\n" + memory.summary + "\nEarlier text\n" + older.slice(offset, end),
    );
    if (!summary.trim() || summary.length > 4000)
      throw Error(t("Empty or oversized summary. Try again.", "摘要为空或过长，请重试。"));
    memory.summary = summary;
    memory.prefix = older.slice(0, end);
  }
  status(
    t("Replying · keeping ", "正在回复 · 保留 ") +
      keep +
      t(" lines", " 行") +
      (cut ? t(" · summarized ", "，已摘要 ") + cut + t(" lines", " 行") : ""),
  );
  const context = (cut ? "Summary\n" + memory.summary + "\n\n" : "") + "Recent transcript\n";
  const question = rows.slice(Math.max(start, cut)).join("\n");
  return ask("reply", question, context + format(cut, start));
}
