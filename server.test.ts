import assert from "node:assert/strict";
import { test } from "node:test";
import { isLocal } from "./server.ts";

test("only requests addressed to this machine are local", () => {
  for (const host of ["localhost:3000", "127.0.0.1:3000", "localhost"]) {
    assert.equal(isLocal(host), true, host);
  }

  for (const host of ["evil.example:3000", "localhost.evil.example", "127.0.0.1.evil.example:3000", "", undefined]) {
    assert.equal(isLocal(host), false, String(host));
  }
});
