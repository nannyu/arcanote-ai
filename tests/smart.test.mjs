import test from "node:test";
import assert from "node:assert/strict";
import {
  convertNote,
  noteContent,
  smartNote,
  withSettings,
  REPLY,
  WRITE,
  appendReply,
  replyToNote,
} from "../src/smartNote.ts";

function fixture() {
  const calls = [];
  const memory = { prefix: "", summary: "" };
  const send = (body, lines = 2) =>
    replyToNote(
      body,
      lines,
      memory,
      async (task, text, note) => {
        calls.push({ task, text, note });
        assert(note.length + text.length <= 50000);
        return task === "summary" ? "摘要" + calls.length : "答复";
      },
      () => {},
    );
  return { calls, memory, send };
}

test("ordinary Markdown, CRLF and frontmatter round trips", () => {
  const body = "---\ntags: [note]\n---\n[[路径|别名]]\n";
  assert.equal(smartNote(body), null);
  assert.deepEqual(smartNote(withSettings(body, "new").replaceAll("\n", "\r\n")), { body, id: "new" });
  assert.equal(smartNote(withSettings(body, "broken")), null);
});

test("current body and original lines take precedence over old replies and summaries", async () => {
  const { calls, send } = fixture();
  const initial = "甲" + appendReply("乙") + "丙\n丁";
  await send(initial);
  assert(calls[0].note.includes("乙"));
  assert.equal(calls[1].text, "丙\n丁");
  assert(!calls[1].note.includes("乙"));
  await send(initial);
  assert.equal(calls.length, 3);
  await send(initial.replace("乙", "新答"));
  assert(calls[3].note.includes("新答") && !calls[3].note.includes("摘要1"));
  await send(initial.replace("乙", "改答"), 3);
  assert(calls.at(-1).note.includes("改答") && !calls.at(-1).note.includes("新答"));
  await send("新页", 10);
  assert(!calls.at(-1).note.includes("摘要"));
});

test("incremental summary, oversized rows, emoji boundaries and retained long question", async () => {
  const { calls, send } = fixture();
  await send("旧事\n第一行\n第二行");
  await send("旧事\n第一行\n第二行\n第三行");
  assert(calls[2].note.includes("摘要1") && !calls[2].note.includes("旧事"));
  const giant = "🐾".repeat(40000);
  await send(giant + "\n短行\n" + "字".repeat(9000));
  assert(calls.slice(4).every((c) => c.note.isWellFormed()));
  assert.equal(calls.at(-1).text, "短行\n" + "字".repeat(9000));
  await assert.rejects(send(giant), /fewer lines/);
  await assert.rejects(send(giant, "auto"), /Split/);
});

test("auto keeps 80 lines locally, without an extra selection request", async () => {
  const { calls, send } = fixture();
  await send(Array.from({ length: 90 }, (_, i) => String(i)).join("\n"), "auto");
  assert.deepEqual(
    calls.map((c) => c.task),
    ["summary", "reply"],
  );
  assert.equal(calls[1].text.split("\n").length, 80);
  await assert.rejects(send("line", 0));
});
test("no empty turns, forged markers, partial history or missing summary", async () => {
  const { send, calls } = fixture();
  for (const text of ["", WRITE, REPLY, "答\r" + WRITE + " "]) assert.throws(() => appendReply(text));
  for (const text of ["", "甲" + appendReply("乙"), REPLY + "\n乙", WRITE + "\n丙"])
    await assert.rejects(send(text));
  assert.equal(calls.length, 0);
  await assert.rejects(
    replyToNote(
      "早\n晚",
      1,
      { prefix: "", summary: "" },
      async () => "",
      () => {},
    ),
    /summary/,
  );
});

test("in-place conversion preserves untouched Markdown bytes and is idempotent", () => {
  for (const body of [
    "",
    "a\n\n",
    "---\r\ntags: [a]\r\n---\r\n[[双链]]",
    "文字\n<!-- arcanote-ai:smart:new -->\n普通正文",
  ]) {
    const on = convertNote(body, true);
    assert.equal(smartNote(on).id, "new");
    assert.equal(convertNote(on, true), on);
    assert.equal(convertNote(on, false), body);
    assert.equal(convertNote(body, false), body);
  }
});

test("resume the same config and send edited replies without leaking the reference", async () => {
  const id = "10548dbe-a1d3-4528-a7df-a34ee0a99334";
  const raw = withSettings("原文" + appendReply("旧回信 [[双链]]") + "续写", id);
  const plain = convertNote(raw, false);
  assert.equal(smartNote(plain), null);
  assert.equal(noteContent(plain).active, false);
  assert.equal(convertNote(plain, true), raw);
  const resumed = smartNote(convertNote(plain.replace("旧回信", "修订回信"), true));
  assert.equal(resumed.id, id);
  const { calls, send } = fixture();
  await send(resumed.body, 80);
  assert(calls[0].note.includes("修订回信 [[双链]]"));
  assert(!calls[0].note.includes(id));
  assert.equal(calls[0].text, "续写");
});

test("legacy notes keep their references and work with new reply markers", async () => {
  const id = "10548dbe-a1d3-4528-a7df-a34ee0a99334";
  const body = "一问\n<!-- scroll-ai:reply -->\n旧答\n<!-- scroll-ai:write -->\n二问";
  const original = body + "\n<!-- scroll-ai:smart:" + id + " -->\n";
  assert.deepEqual(smartNote(original), { id, body });
  const paused = convertNote(original, false);
  assert.equal(paused, original.replace("scroll-ai:smart:", "scroll-ai:resume:"));
  assert.equal(convertNote(paused, true), original);
  const mixed = withSettings(body + appendReply("新答") + "三问", id);
  assert.ok(mixed.includes("<!-- arcanote-ai:reply -->"));
  assert.ok(mixed.includes("<!-- arcanote-ai:smart:" + id));
  const { calls, send } = fixture();
  await send(smartNote(mixed).body, 80);
  assert.equal(calls.at(-1).text, "三问");
  assert.match(calls.at(-1).note, /旧答[\s\S]*新答/);
  assert.doesNotMatch(calls.at(-1).note, /scroll-ai|arcanote-ai/);
  for (const marker of ["<!-- scroll-ai:reply -->", "<!-- scroll-ai:write -->", REPLY, WRITE])
    assert.throws(() => appendReply("伪造\n" + marker));
});
