import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const source = await readFile(new URL("../app.js", import.meta.url), "utf8");
const match = source.match(/async function verifyLinuxZip\\([\\s\\S]*?\\n\\}\\n\\$\\("linux-verify"\\)/);

test("Linux verification requires an explicitly generated Make Mask result", () => {
  assert.ok(match, "verifyLinuxZip handler must exist");
  assert.match(
    match[0],
    /if\\s*\\(!state\\.result\\?\\.json\\)\\s*throw Error\\("Press Make Mask before verifying the Spine project\\."\\)/,
    "verification must fail clearly until Make Mask has produced a Spine JSON result"
  );
  assert.doesNotMatch(
    match[0],
    /await\\s+generate\\(\\)/,
    "Linux verification must not generate a mask implicitly"
  );
});
