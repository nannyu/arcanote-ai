import manifest from "../manifest.json" with { type: "json" };
import { t } from "./i18n";
import type { Message } from "./model";
import type { Usage } from "./workbench";
import type { ChildProcessWithoutNullStreams } from "node:child_process";

export const programs = {
  codex: ["Codex", "codex", "app-server", "--listen", "stdio://"],
  claude: ["Claude Code", "claude"],
  claudeAcp: ["Claude Code · ACP", "claude-agent-acp"],
  agy: ["Antigravity", "agy", "acp", "--disable-telemetry", "--process-per-session"],
  opencode: ["OpenCode", "opencode", "acp"],
  kimi: ["Kimi Code", "kimi", "acp"],
  qwen: ["Qwen Code", "qwen", "--acp"],
  devin: ["Devin", "devin", "acp"],
  reasonix: ["Reasonix", "reasonix", "acp"],
  acp: ["ACP", ""],
} as const;
export type Program = keyof typeof programs;
export type Agent = { kind: Program; executable: string };
export type Hooks = {
  progress?: (activity: string) => void;
  delta?: (text: string) => void;
  approve?: (details: string, signal: AbortSignal) => Promise<boolean>;
};
type Packet = Record<string, any>;
type Options = Hooks & {
  signal: AbortSignal;
  model: string;
  agent: Agent;
  workspace?: string;
  record?: (usage?: Usage) => void;
};
const stopped = () => Error(t("Stopped.", "已停止。"));
const incomplete = () =>
  Error(
    t(
      "Agent did not finish. Check its login and model in a terminal.",
      "Agent 未完成请求，请在终端检查登录和模型。",
    ),
  );

// Resolve only desktop modules, and only after an explicit desktop action.
function desktop() {
  const fs = require("node:fs") as typeof import("node:fs");
  const path = require("node:path") as typeof import("node:path");
  const os = require("node:os") as typeof import("node:os");
  const { spawn } = require("node:child_process") as typeof import("node:child_process");
  const paths = [
    ...(process.env.PATH || "").split(path.delimiter),
    "/opt/homebrew/bin",
    "/usr/local/bin",
    path.join(os.homedir(), ".local", "bin"),
    path.join(os.homedir(), ".bun", "bin"),
    path.join(os.homedir(), ".opencode", "bin"),
  ].filter((x) => path.isAbsolute(x));
  return { fs, path, os, spawn, paths };
}
export function binary(kind: Program, value = "") {
  const { path, fs, paths } = desktop();
  const name = value.trim() || programs[kind][1];
  if (!name || name.includes("\0") || (!path.isAbsolute(name) && name !== programs[kind][1])) return "";
  const candidates = path.isAbsolute(name)
    ? [name]
    : paths.map((folder) => path.join(folder, process.platform === "win32" ? name + ".exe" : name));
  for (const file of candidates) {
    try {
      if (!fs.statSync(file).isFile() || /\.(cmd|bat)$/i.test(file)) continue;
      fs.accessSync(file, fs.constants.X_OK);
      return file;
    } catch {
      continue;
    }
  }
  return "";
}
const modelOption = (s: Packet) =>
  s.configOptions?.find((c: Packet) => c.category === "model" || c.id === "model");
function models(s: Packet): string[] {
  const list =
    s.models?.availableModels?.map((x: Packet) => x.modelId) ??
    modelOption(s)
      ?.options?.flatMap((x: Packet) => x.options ?? [x])
      .map((x: Packet) => x.value) ??
    [];
  return unique(list);
}
function unique(values: unknown[]) {
  return [
    "default",
    ...new Set(
      values.filter(
        (v): v is string =>
          typeof v === "string" &&
          v !== "default" &&
          v.length <= 180 &&
          !!v.trim() &&
          !/[\x00-\x1f]/.test(v),
      ),
    ),
  ].slice(0, 150);
}
function usage(a: unknown, b: unknown): Usage | undefined {
  return typeof a === "number" &&
    typeof b === "number" &&
    Number.isSafeInteger(a) &&
    Number.isSafeInteger(b) &&
    a >= 0 &&
    b >= 0
    ? { input: a, output: b }
    : undefined;
}
function activity(name: string) {
  const known: Record<string, string> = {
    read: t("Reading", "读取文件"),
    edit: t("Editing", "编辑文件"),
    search: t("Searching", "搜索资料"),
    execute: t("Running command", "执行命令"),
    fetch: t("Fetching", "获取资料"),
    commandExecution: t("Running command", "执行命令"),
    fileChange: t("Editing", "编辑文件"),
    plan: t("Planning", "制定计划"),
  };
  return Object.hasOwn(known, name) ? known[name] : t("Using tools", "调用工具");
}

class Channel {
  private pending = new Map<number, { resolve: (x: Packet) => void; reject: (e: Error) => void }>();
  private seq = 0;
  private failure?: Error;
  private proc: ChildProcessWithoutNullStreams;
  private temp = "";
  private closed = false;
  private timer: ReturnType<typeof setTimeout>;
  private ended = false;
  private count = 0;
  private bytes = 0;
  private cleanup = () => {};
  private controller = new AbortController();
  onMessage: (msg: Packet) => void = () => {};
  onStop: (error?: Error) => void = () => {};
  constructor(
    agent: Agent,
    readonly cwd: string,
    args: string[],
    temporary: boolean,
  ) {
    const { fs, path, spawn, paths } = desktop();
    const exe = binary(agent.kind, agent.executable);
    if (!exe)
      throw Error(
        t("Executable unavailable. Check the absolute path.", "找不到可执行文件，请检查绝对路径。"),
      );
    if (temporary) {
      this.temp = cwd;
      this.cleanup = () => fs.rmSync(this.temp, { recursive: true, force: true, maxRetries: 2 });
    }
    const child = (this.proc = spawn(exe, args, {
      cwd,
      shell: false,
      windowsHide: true,
      detached: process.platform !== "win32",
      env: { ...process.env, PATH: [path.dirname(exe), ...paths].join(path.delimiter) },
    }));
    child.stderr.resume();
    this.timer = setTimeout(() => this.stop(incomplete()), 45000);
    child.on("error", () => this.stop(incomplete()));
    child.stdin.on("error", () => this.stop(incomplete()));
    child.on("close", (code) => {
      this.ended = true;
      if (!this.closed) this.stop(code === 0 ? undefined : incomplete());
      try {
        this.cleanup();
      } catch {
        console.warn("Agent temporary directory cleanup failed");
      }
    });
    let buffer = "";
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) => {
      if (this.closed) return;
      try {
        this.bytes += chunk.length;
        if (this.bytes > 24000000) throw incomplete();
        buffer += chunk;
        const lines = buffer.split("\n");
        buffer = lines.pop()!;
        if (buffer.length > 4000000) throw incomplete();
        for (const line of lines) {
          if (this.closed) return;
          if (!line.trim()) continue;
          if (++this.count > 50000) throw incomplete();
          if (agent.kind === "claude" && args.includes("--version")) continue;
          const m = JSON.parse(line),
            cb = !m.method && this.pending.get(m.id);
          if (cb) {
            this.pending.delete(m.id);
            if (m.error?.code === -32000 && /auth|sign in|login/i.test(m.error.message ?? ""))
              cb.reject(Error(t("Sign in to the CLI in a terminal first.", "请先在终端登录此 CLI。")));
            else if (m.error || !m.result) cb.reject(incomplete());
            else cb.resolve(m.result);
          } else this.onMessage(m);
        }
      } catch {
        this.stop(incomplete());
      }
    });
  }
  guard(signal: AbortSignal) {
    if (signal.aborted) throw stopped();
    const cancel = () => this.stop(stopped());
    signal.addEventListener("abort", cancel, { once: true });
    return () => signal.removeEventListener("abort", cancel);
  }
  get signal() {
    return this.controller.signal;
  }
  get alive() {
    return !this.closed;
  }
  timeout(ms: number) {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.stop(Error(t("Agent timed out.", "Agent 请求超时。"))), ms);
  }
  send(packet: Packet) {
    if (!this.closed) this.proc.stdin.write(JSON.stringify({ jsonrpc: "2.0", ...packet }) + "\n");
  }
  input(text: string) {
    this.proc.stdin.end(text);
  }
  rpc(method: string, params: Packet) {
    return new Promise<Packet>((resolve, reject) => {
      if (this.closed) return reject(this.failure || incomplete());
      const id = ++this.seq;
      this.pending.set(id, { resolve, reject });
      this.send({ method, id, params });
    });
  }
  stop(error?: Error) {
    if (this.closed) return;
    this.closed = true;
    clearTimeout(this.timer);
    this.controller.abort();
    this.failure = error || incomplete();
    for (const cb of this.pending.values()) cb.reject(this.failure);
    this.pending.clear();
    this.onStop(error);
    if (!this.ended && this.proc.pid) {
      if (process.platform === "win32") this.proc.kill();
      else
        try {
          process.kill(-this.proc.pid, "SIGKILL");
        } catch {
          this.proc.kill();
        }
    }
  }
}
function launch(o: Options, extra: string[] = []) {
  const { fs, os, path } = desktop(),
    { kind, executable } = o.agent;
  if (!Object.hasOwn(programs, kind) || !binary(kind, executable))
    throw Error(t("CLI not found. Check the path in Settings.", "找不到 CLI，请在设置中检查路径。"));
  const dir = o.workspace || fs.mkdtempSync(path.join(os.tmpdir(), "arcanote-agent-"));
  try {
    return new Channel(o.agent, dir, [...programs[kind].slice(2), ...extra], !o.workspace);
  } catch (e) {
    if (!o.workspace) fs.rmSync(dir, { recursive: true, force: true });
    throw e;
  }
}
async function permission(c: Channel, m: Packet, o: Options, id?: string) {
  const p = m.params ?? {},
    acp = m.method === "session/request_permission";
  const option = acp && p.options?.find((x: Packet) => x.kind === "allow_once");
  const supported =
    option ||
    ["item/fileChange/requestApproval", "item/commandExecution/requestApproval"].includes(m.method);
  const details = JSON.stringify(
    {
      tool: p.toolCall?.title ?? m.method,
      command: p.command,
      reason: p.reason,
      target: p.grantRoot,
      input: p.toolCall?.rawInput,
    },
    null,
    2,
  );
  let yes = false;
  const sameSession = id && (acp ? p.sessionId : p.threadId) === id;
  if (sameSession && o.workspace && supported && o.approve && details.length <= 12000) {
    try {
      yes = await o.approve(details, c.signal);
    } catch {
      yes = false;
    }
  }
  if (acp)
    c.send({
      id: m.id,
      result: {
        outcome: yes ? { outcome: "selected", optionId: option.optionId } : { outcome: "cancelled" },
      },
    });
  else if (supported) c.send({ id: m.id, result: { decision: yes ? "accept" : "decline" } });
  else c.send({ id: m.id, error: { code: -32601, message: "Unsupported agent request" } });
}
async function initialize(c: Channel, kind: Program) {
  if (kind === "codex") {
    await c.rpc("initialize", {
      clientInfo: { name: "arcanote_ai", title: "Arcanote AI", version: manifest.version },
      capabilities: {},
    });
    c.send({ method: "initialized" });
    return {};
  }
  const init = await c.rpc("initialize", {
    protocolVersion: 1,
    clientCapabilities: {},
    clientInfo: { name: "Arcanote AI", version: manifest.version },
  });
  if (init.protocolVersion !== 1) throw incomplete();
  const s = await c.rpc("session/new", { cwd: c.cwd, mcpServers: [] });
  if (!s.sessionId) throw incomplete();
  return s;
}
export async function discover(agent: Agent, signal: AbortSignal) {
  if (signal.aborted) throw stopped();
  const o = { agent, signal, model: "default" };
  const c = launch(o, agent.kind === "claude" ? ["--version"] : []);
  const release = c.guard(signal);
  try {
    if (agent.kind === "claude") {
      return await new Promise<string[]>((resolve, reject) => {
        c.onStop = (err) => (err ? reject(err) : resolve(["default"]));
      });
    }
    c.onMessage = (m) => {
      if (m.id != null && m.method) void permission(c, m, o);
    };
    const s = await initialize(c, agent.kind);
    if (agent.kind === "codex") {
      const list = await c.rpc("model/list", { limit: 100 });
      return unique(list.data.filter((x: Packet) => !x.hidden).map((x: Packet) => x.model ?? x.id));
    }
    return models(s);
  } finally {
    release();
    c.stop();
  }
}
export class AgentRuntime {
  private active?: Channel;
  private live?: { c: Channel; key: string; id: string };
  stop() {
    this.active?.stop(stopped());
    this.live?.c.stop(stopped());
    this.live = undefined;
  }
  async run(o: Options, messages: Message[], tab?: string) {
    if (o.signal.aborted) throw stopped();
    if (!messages.length || messages.reduce((n, m) => n + m.content.length, 0) > 100000)
      throw Error(t("Reduce context or start a new chat.", "请减少上下文或新建对话。"));
    const kind = o.agent.kind,
      claude = kind === "claude",
      codex = kind === "codex";
    const key = JSON.stringify([tab, o.agent, o.model, o.workspace]);
    if (this.live && (!tab || this.live.key !== key || !this.live.c.alive)) this.stop();
    const args = claude
      ? [
          "-p",
          "--output-format",
          "stream-json",
          "--verbose",
          "--no-session-persistence",
          ...(o.workspace ? ["--permission-mode", "plan"] : ["--tools", ""]),
          ...(o.model === "default" ? [] : ["--model", o.model]),
        ]
      : [];
    const c = this.live?.c ?? launch(o, args);
    this.active = c;
    const release = c.guard(o.signal);
    let id = this.live?.id,
      answer = "",
      counts: Usage | undefined,
      ok = false;
    const prompt = this.live ? messages.at(-1)!.content : JSON.stringify(messages);
    const delta = (text: string) => {
      if (typeof text !== "string" || answer.length + text.length > 160000 || text.includes("\0"))
        throw incomplete();
      answer += text;
      o.delta?.(text);
    };
    c.timeout(600000);
    try {
      c.onMessage = (m) => {
        if (m.method && m.id != null) void permission(c, m, o);
      };
      if (!id && !claude) {
        const session = await initialize(c, kind);
        if (codex) {
          const start = await c.rpc("thread/start", {
            cwd: c.cwd,
            ephemeral: true,
            approvalPolicy: o.workspace ? "on-request" : "never",
            sandbox: o.workspace ? "workspace-write" : "read-only",
            ...(o.model === "default" ? {} : { model: o.model }),
            ...(!o.workspace
              ? {
                  config: {
                    web_search: "disabled",
                    mcp_servers: {},
                    features: { shell_tool: false, unified_exec: false, multi_agent: false },
                  },
                }
              : {}),
          });
          id = start.thread?.id;
        } else {
          id = session.sessionId;
          if (o.model !== "default") {
            const opt = modelOption(session);
            if (opt)
              await c.rpc("session/set_config_option", {
                sessionId: id,
                configId: opt.id,
                value: o.model,
              });
            else await c.rpc("session/set_model", { sessionId: id, modelId: o.model });
          }
        }
        if (!id) throw incomplete();
      }
      if (tab && !claude && id) this.live = { key, c, id };
      if (claude) {
        await new Promise<void>((resolve, reject) => {
          let result = false;
          c.onStop = (e) => (e || !result ? reject(e ?? incomplete()) : resolve());
          c.onMessage = (m) => {
            if (m.type === "assistant")
              for (const block of m.message?.content ?? []) {
                if (block.type === "tool_use") o.progress?.(activity(block.name));
                if (block.type === "text") delta(block.text);
              }
            if (m.type === "result") {
              if (m.is_error || m.subtype !== "success") return reject(incomplete());
              if (m.result) answer = m.result;
              counts = usage(m.usage?.input_tokens, m.usage?.output_tokens);
              result = true;
            }
          };
          c.input(prompt);
        });
      } else if (codex) {
        await new Promise<void>((resolve, reject) => {
          c.onStop = (e) => reject(e ?? incomplete());
          c.onMessage = (m) => {
            if (m.id != null && m.method) {
              void permission(c, m, o, id);
              return;
            }
            const p = m.params;
            if (p?.threadId !== id) return;
            if (m.method === "item/agentMessage/delta") delta(p.delta);
            if (m.method === "item/started" && p.item?.type !== "agentMessage")
              o.progress?.(activity(p.item?.type));
            if (m.method === "thread/tokenUsage/updated") {
              const u = p.tokenUsage?.last;
              const next = usage(u?.inputTokens, u?.outputTokens);
              if (next)
                counts = {
                  input: (counts?.input ?? 0) + next.input,
                  output: (counts?.output ?? 0) + next.output,
                };
            }
            if (m.method === "turn/completed")
              p.turn?.status === "completed" ? resolve() : reject(incomplete());
          };
          c.rpc("turn/start", {
            threadId: id,
            input: [{ type: "text", text: prompt, text_elements: [] }],
          }).catch(reject);
        });
      } else {
        c.onMessage = (m) => {
          if (m.id != null && m.method) {
            void permission(c, m, o, id);
            return;
          }
          if (m.method !== "session/update" || m.params?.sessionId !== id) return;
          const u = m.params.update;
          if (u.sessionUpdate === "agent_message_chunk" && u.content?.type === "text")
            delta(u.content.text);
          if (u.sessionUpdate === "tool_call" || u.sessionUpdate === "plan")
            o.progress?.(activity(u.kind ?? u.sessionUpdate));
        };
        const end = await c.rpc("session/prompt", {
          sessionId: id,
          prompt: [{ type: "text", text: prompt }],
        });
        if (end.stopReason !== "end_turn") throw incomplete();
        counts = usage(end.usage?.inputTokens, end.usage?.outputTokens);
      }
      if (o.signal.aborted || !answer.trim() || answer.length > 160000 || answer.includes("\0"))
        throw incomplete();
      o.record?.(counts);
      ok = true;
      return answer.trim();
    } finally {
      release();
      if (this.active === c) this.active = undefined;
      if (!ok || !tab || claude) {
        c.stop();
        if (this.live?.c === c) this.live = undefined;
      } else {
        c.onMessage = () => {};
        c.onStop = () => {};
        c.timeout(300000);
      }
    }
  }
}
