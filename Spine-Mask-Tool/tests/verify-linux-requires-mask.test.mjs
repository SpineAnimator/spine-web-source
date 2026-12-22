import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const source = await readFile(new URL("../app.js", import.meta.url), "utf8");
const start = source.indexOf("async function verifyLinuxZip(");
const end = source.indexOf('\n$("linux-verify")', start);
const handler = start >= 0 && end > start ? source.slice(start, end) : "";

test("Linux verification requires an explicitly generated Make Mask result", () => {
  assert.ok(handler, "verifyLinuxZip handler must exist");
  assert.ok(
    handler.includes('if(!state.result?.json)\n      throw Error("Press Make Mask before verifying the Spine project.");'),
    "verification must fail clearly until Make Mask has produced a Spine JSON result"
  );
  assert.equal(
    handler.includes("await generate()"),
    false,
    "Linux verification must not generate a mask implicitly"
  );
});
