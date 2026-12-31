import { Notice } from "obsidian";
import { binary, discover, programs, type Program } from "./agents";
import { t } from "./i18n";
import type ArcanoteAI from "./main";
import { button, notify } from "./ui";

export function agentSettings(root: HTMLElement, z: ArcanoteAI, refresh: () => void) {
  const box = root.createEl("details", { cls: "sai-agents" });
  box.createEl("summary", { text: t("Desktop CLI agents", "本机 CLI Agent") });
  box.createEl("p", {
    text: t(
      "Use a trusted CLI signed in on this computer. It runs with your OS permissions. A temporary working directory is not a sandbox. Enter an absolute executable path if discovery fails.",
      "使用本机已登录的可信 CLI。进程使用你的系统权限，临时工作目录不提供安全隔离。未找到程序时可填绝对路径。",
    ),
  });
  const kind = box.createEl("select");
  kind.ariaLabel = t("Agent", "Agent 类型");
  for (const [key, [name]] of Object.entries(programs))
    kind.createEl("option", { value: key, text: name });
  const file = box.createEl("input", {
    placeholder: t("Absolute executable path", "可执行文件绝对路径"),
  });
  const info = box.createEl("small");
  info.setAttribute("role", "status");
  const model = box.createEl("input", { placeholder: t("Model ID or default", "模型 ID 或 default") });
  const options = box.createEl("datalist");
  options.id = "sai-agent-" + crypto.randomUUID();
  model.setAttribute("list", options.id);
  const actions = box.createDiv({ cls: "sai-tools" });
  const choose = () => {
    const k = kind.value as Program;
    file.value = binary(k);
    model.value = "default";
    options.empty();
    info.setText(
      file.value
        ? t("Found locally. Test to discover models.", "已找到程序，点击检测可读取模型。")
        : t("Not found. Install and sign in from a terminal.", "未找到程序，请在终端安装并登录。"),
    );
  };
  const agent = () => {
    const k = kind.value as Program,
      executable = binary(k, file.value);
    if (!executable) throw Error(t("Executable not found.", "找不到该可执行文件。"));
    return { kind: k, executable };
  };
  let task: AbortController | undefined;
  const test = button(actions, t("Test connection", "检测连接"), () => void probe());
  const add = button(actions, t("Add agent", "添加 Agent"), () => {
    try {
      const a = agent(),
        m = model.value.trim() || "default";
      if (!/^[a-zA-Z0-9][a-zA-Z0-9_/.:@+\-]{0,179}$/.test(m))
        throw Error(t("Check the model ID.", "请检查模型 ID。"));
      if (
        z.profiles.some(
          (p) => p.agent?.kind === a.kind && p.agent?.executable === a.executable && p.model === m,
        )
      )
        throw Error(t("Already added.", "已有此配置。"));
      z.setProfiles([
        ...z.profiles,
        { agent: a, id: crypto.randomUUID(), model: m, base: "", keyed: false },
      ]);
      refresh();
      new Notice(programs[a.kind][0] + " · " + m);
    } catch (e) {
      notify(e);
    }
  });
  async function probe() {
    if (task) {
      task.abort();
      return;
    }
    task = new AbortController();
    z.probe = task;
    test.setText(t("Cancel", "取消"));
    file.disabled = kind.disabled = add.disabled = true;
    info.setText(t("Connecting…", "连接中…"));
    try {
      const values = await discover(agent(), task.signal);
      options.empty();
      for (const value of values) options.createEl("option", { value });
      info.setText(
        kind.value === "claude"
          ? t(
              "CLI version checked. Login is checked on first use.",
              "已检查 CLI 版本，首次请求时验证登录。",
            )
          : t("Connected · ", "已连接 · ") + values.join(" · "),
      );
    } catch (e) {
      info.setText(e instanceof Error ? e.message : String(e));
    } finally {
      if (z.probe === task) z.probe = undefined;
      task = undefined;
      file.disabled = kind.disabled = add.disabled = false;
      test.setText(t("Test connection", "检测连接"));
    }
  }
  kind.onchange = choose;
  file.oninput = () => {
    options.empty();
    info.setText("");
  };
  box.ontoggle = () => {
    if (box.open && !file.value) choose();
    else if (!box.open) task?.abort();
  };
}

export function approve(root: HTMLElement, details: string, signal: AbortSignal) {
  return new Promise<boolean>((resolve) => {
    if (signal.aborted) {
      resolve(false);
      return;
    }
    const d = root.ownerDocument.body.createEl("dialog", { cls: "ai-review" });
    d.createEl("strong", { text: t("Agent permission request", "Agent 操作授权") });
    d.createEl("pre", { text: details });
    const buttons = d.createEl("footer");
    const close = () => d.close();
    button(buttons, t("Deny", "拒绝"), close);
    button(buttons, t("Allow once", "仅允许这次"), () => d.close("yes"));
    signal.addEventListener("abort", close, { once: true });
    d.onclose = () => {
      signal.removeEventListener("abort", close);
      d.remove();
      resolve(d.returnValue === "yes" && !signal.aborted);
    };
    d.showModal();
  });
}
