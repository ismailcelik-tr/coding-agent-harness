import assert from "node:assert/strict";
import { test } from "node:test";
import type Anthropic from "@anthropic-ai/sdk";
import { compact, type Conversation, fit, needsCompaction } from "./context.ts";

const user = (content: string): Anthropic.MessageParam => ({ role: "user", content });
const assistant = (content: string): Anthropic.MessageParam => ({ role: "assistant", content });
const result = (content: string): Anthropic.MessageParam => ({
  role: "user",
  content: [{ type: "tool_result", tool_use_id: "a", content }],
});

test("fit leaves a short result alone", () => {
  assert.equal(fit("abc", 3), "abc");
});

test("fit cuts the middle of a long result and says which lines are gone", () => {
  assert.equal(
    fit("1\n2\n3\n4\n5\n6", 6),
    "1\n2\n[Cut: 5 of 11 characters missing here, in lines 2-5 of this result. Ask for a smaller part.]\n5\n6",
  );
});

test("compaction is due only near the limit", () => {
  assert.equal(needsCompaction({ messages: [], tokens: 10 }), false);
  assert.equal(needsCompaction({ messages: [], tokens: 1_000_000 }), true);
});

test("compact keeps the last exchange and the request, word for word", async () => {
  const recent = [assistant("reading b"), result("b")];
  const older = [user("Fix the bug."), assistant("reading a"), result("a")];
  const conversation: Conversation = { messages: [...older, ...recent], tokens: 9000 };
  let seen: Anthropic.MessageParam[] = [];

  await compact(conversation, "Fix the bug.", async (messages) => {
    seen = messages;
    return "Read a.";
  });

  assert.deepEqual(seen, older);
  assert.deepEqual(conversation.messages.slice(1), recent);
  assert.equal(conversation.tokens, 0);

  const [first] = conversation.messages;
  assert.equal(first?.role, "user");
  assert.match(String(first?.content), /Read a\./);
  assert.match(String(first?.content), /current request.*\nFix the bug\./);
});

test("compact does not repeat a request that is still in the history", async () => {
  const conversation: Conversation = {
    messages: [user("Hi"), assistant("Hello"), user("Fix the bug.")],
    tokens: 9000,
  };
  conversation.messages.unshift(user("Old"), assistant("Done"));

  await compact(conversation, "Fix the bug.", async () => "Said hi.");

  assert.equal(conversation.messages.length, 3);
  assert.doesNotMatch(String(conversation.messages[0]?.content), /Fix the bug/);
  assert.deepEqual(conversation.messages.at(-1), user("Fix the bug."));
});

test("compact skips a history with nothing old to summarize", async () => {
  const messages = [user("Read a."), assistant("reading a"), result("a")];
  const conversation: Conversation = { messages: [...messages], tokens: 9000 };

  await compact(conversation, "Read a.", async () => assert.fail("must not summarize"));

  assert.deepEqual(conversation.messages, messages);
});
