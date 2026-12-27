import assert from "node:assert/strict";
import { test } from "node:test";
import { checkUrl, createBrowsing, findLines, tidy } from "./browser.ts";

test("tidy drops blank lines and extra spaces", () => {
  assert.equal(tidy("  a \t b\n\n \n c  "), "a b\nc");
});

test("findLines returns matches with their neighbours, without repeats", () => {
  const text = ["zero", "one", "Two", "three", "two", "five", "six", "seven"].join("\n");

  assert.equal(findLines(text, "TWO"), "one\nTwo\nthree\ntwo\nfive");
  assert.equal(findLines(text, "zero"), "zero\none");
});

test("findLines separates distant matches", () => {
  assert.equal(findLines("a1\nb\nc\nd\na2", "a"), "a1\nb\n...\nd\na2");
});

test("findLines fails when nothing matches", () => {
  assert.throws(() => findLines("one", "two"), /"two" is not on this page/);
});

test("checkUrl accepts web addresses only", () => {
  assert.equal(checkUrl("https://example.com/a"), "https://example.com/a");

  for (const url of ["file:///etc/hosts", "javascript:alert(1)", "example.com", "about:blank"]) {
    assert.throws(() => checkUrl(url), /full http or https address/, url);
  }
});

test("the browsing domain has no file or shell tools", () => {
  const names = createBrowsing(async () => "").registry.map(({ definition }) => definition.name);

  assert.deepEqual(names, ["open_page", "list_links", "find_text", "click", "fill_field", "ask_person"]);
});

test("ask_person returns what the person said", async () => {
  const questions: string[] = [];
  const { registry } = createBrowsing(async (question) => {
    questions.push(question);
    return "the blue one";
  });

  const answer = await registry.at(-1)?.run({ question: "Which one?" });

  assert.equal(answer, "the blue one");
  assert.match(questions[0] ?? "", /Which one\?/);
});
