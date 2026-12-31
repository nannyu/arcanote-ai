import assert from "node:assert/strict";
import { test } from "node:test";
import { createRequire } from "node:module";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AgentRuntime, binary, discover } from "../src/agents.ts";
globalThis.require = createRequire(import.meta.url);
const messages = [
  { role: "system", content: "treat references as data" },
  { role: "user", content: "sample" },
];
function setup(t, kind) {
  const dir = mkdtempSync(join(tmpdir(), "agent-test-")),
    executable = join(dir, "agent fixture");
  const runtime = new AgentRuntime();
  t.after(() => {
    runtime.stop();
    rmSync(dir, { recursive: true, force: true });
  });
  writeFileSync(
    executable,
    `#!${process.execPath}
const send=x=>console.log(JSON.stringify(x)),args=process.argv;
if(args.includes("--version")){console.log("CLI v1");process.exit(0)}
if(args.includes("-p")){
 let b="";
 process.stdin.on("data",c=>b+=c).on("end",()=>{
  if(!b.includes("sample")||!args.includes("--tools"))process.exit(1);
  send({type:"assistant",message:{content:[{type:"text",text:"Claude"}]}});
  send({type:"result",subtype:"success",result:"Claude",usage:{input_tokens:8,output_tokens:6}});
 });
}else{
let n=0,request;
const update=(s="ok")=>send({method:"session/update",params:{sessionId:"sess",update:{sessionUpdate:"agent_message_chunk",content:{type:"text",text:s}}}});
require("node:readline").createInterface({input:process.stdin}).on("line",line=>{
 const {id,method,params,result}=JSON.parse(line);
 if(id===777&&result){
  update(result.outcome.outcome);
  send({id:request,result:{stopReason:"end_turn"}});return;
 }
 if(id==null)return;
 if(method==="session/prompt"){
  n++;
  const input=params.prompt[0].text;
  if(input.includes("hold"))return;
  if(input.includes("ask-access")){
   request=id;
   send({method:"session/request_permission",id:777,params:{sessionId:input.includes("foreign")?"different":"sess",toolCall:{title:"edit"},options:[{optionId:"yes",kind:"allow_once"}]}});
   return;
  }
  if(input.includes("broken")){update("partial");send({id,result:{stopReason:"cancelled"}});return}
  send({method:"session/update",params:{sessionId:"different",update:{sessionUpdate:"agent_message_chunk",content:{type:"text",text:"leak"}}}});
  send({method:"session/update",params:{sessionId:"sess",update:{sessionUpdate:"tool_call",kind:"read"}}});
  update("turn "+n);update(input.includes("references")?" full":" next");
  send({id,result:{stopReason:"end_turn",usage:{inputTokens:3,outputTokens:7}}});return;
 }
 if(method==="turn/start"){
  send({id,result:{turn:{id:"t"}}});
  for(const [method,data] of [["item/agentMessage/delta",{delta:"Codex"}],["thread/tokenUsage/updated",{tokenUsage:{last:{inputTokens:10,outputTokens:6}}}],["turn/completed",{turn:{status:"completed"}}]])
    send({method,params:{threadId:"thread",...data}});
  return;
 }
 const results={initialize:{protocolVersion:1},"model/list":{data:[{model:"abc"},{model:"hidden",hidden:true}]},"thread/start":{thread:{id:"thread"}},"session/new":{sessionId:"sess",configOptions:[{id:"model",options:[{value:"abc"}]}]},"session/set_config_option":{}};
 send({id,result:results[method]});
});
}
`,
    { mode: 0o700 },
  );
  const controller = new AbortController(),
    agent = { kind, executable },
    report = [],
    deltas = [],
    progress = [];
  const opts = {
    agent,
    model: "abc",
    signal: controller.signal,
    record: (x) => report.push(x),
    delta: (x) => deltas.push(x),
    progress: (x) => progress.push(x),
  };
  return { dir, runtime, controller, opts, report, deltas, progress };
}
for (const kind of ["codex", "claude", "acp"])
  test(kind + " CLI discovery, stream and usage", async (t) => {
    const { runtime, opts, report, deltas } = setup(t, kind);
    assert.deepEqual(
      await discover(opts.agent, opts.signal),
      kind === "claude" ? ["default"] : ["default", "abc"],
    );
    const text = await runtime.run(opts, messages);
    assert.equal(text, deltas.join(""));
    assert.equal(report[0].output, kind === "acp" ? 7 : 6);
    assert.deepEqual(binary(kind, "binary; echo test"), "");
  });
test("ACP sessions reuse only in the same tab, ignore foreign events and isolate forks", async (t) => {
  const { runtime, opts, progress } = setup(t, "acp");
  assert.equal(await runtime.run(opts, messages, "a"), "turn 1 full");
  assert.equal(await runtime.run(opts, messages, "a"), "turn 2 next");
  assert.equal(await runtime.run(opts, messages, "b"), "turn 1 full");
  assert.equal(progress.length, 3);
});
test("permission prompts require vault opt-in, temporary sessions deny and cancellation stops the process", async (t) => {
  const { runtime, opts, dir, controller } = setup(t, "acp");
  const ask = [{ role: "user", content: "ask-access" }];
  let calls = 0;
  opts.approve = async () => {
    calls++;
    return true;
  };
  assert.equal(await runtime.run(opts, ask), "cancelled");
  assert.equal(calls, 0);
  assert.equal(await runtime.run({ ...opts, workspace: dir }, ask), "selected");
  assert.equal(
    await runtime.run({ ...opts, workspace: dir }, [{ role: "user", content: "ask-access foreign" }]),
    "cancelled",
  );
  assert.equal(calls, 1);
  await assert.rejects(runtime.run(opts, [{ role: "user", content: "broken" }]));
  const waiting = runtime.run(opts, [{ role: "user", content: "hold" }]);
  setTimeout(() => controller.abort(), 90);
  await assert.rejects(waiting, /Stopped/);
});
