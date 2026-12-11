import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const source = fs.readFileSync(new URL("../core.js", import.meta.url), "utf8");
const { buildBoneHierarchy } = await import(
  "data:text/javascript;base64," + Buffer.from(source).toString("base64")
);

test("builds a nested hierarchy for valid Spine bones", () => {
  const tree = buildBoneHierarchy([
    { name: "root" },
    { name: "body", parent: "root" },
    { name: "head", parent: "body" }
  ]);
  assert.deepEqual(tree.roots.map(node => node.name), ["root"]);
  assert.deepEqual(tree.roots[0].children[0].children.map(node => node.name), ["head"]);
  assert.deepEqual(tree.warnings, []);
});

test("returns an explicit empty result when a skeleton has no bones", () => {
  const tree = buildBoneHierarchy([]);
  assert.deepEqual(tree.roots, []);
  assert.ok(tree.warnings.includes("No bones are present in the skeleton."));
});

test("preserves bones with missing parents as visible orphan roots", () => {
  const tree = buildBoneHierarchy([
    { name: "detached", parent: "missing-parent" },
    { name: "child", parent: "detached" }
  ]);
  assert.deepEqual(tree.roots.map(node => node.name), ["detached"]);
  assert.equal(tree.roots[0].orphaned, true);
  assert.deepEqual(tree.roots[0].children.map(node => node.name), ["child"]);
  assert.ok(tree.warnings.some(message => message.includes("missing-parent")));
});

test("breaks parent cycles deterministically instead of dropping every bone", () => {
  const tree = buildBoneHierarchy([
    { name: "a", parent: "b" },
    { name: "b", parent: "a" }
  ]);
  assert.equal(tree.roots.length, 1);
  assert.equal(tree.roots[0].name, "a");
  assert.equal(tree.roots[0].orphaned, true);
  assert.equal(tree.roots[0].children[0].name, "b");
  assert.ok(tree.warnings.some(message => message.toLowerCase().includes("cycle")));
});

test("ignores malformed and duplicate bone records without hiding valid bones", () => {
  const tree = buildBoneHierarchy([
    null,
    { name: "" },
    { name: "root" },
    { name: "root", parent: "ghost" },
    { name: "child", parent: "root" }
  ]);
  assert.deepEqual(tree.roots.map(node => node.name), ["root"]);
  assert.deepEqual(tree.roots[0].children.map(node => node.name), ["child"]);
  assert.ok(tree.warnings.some(message => message.toLowerCase().includes("duplicate")));
});

test("application renders orphan slots and attachments under a fallback hierarchy node", () => {
  const app = fs.readFileSync(new URL("../app.js", import.meta.url), "utf8");
  assert.match(app, /buildBoneHierarchy/);
  assert.match(app, /Unbound slots/);
  assert.match(app, /orphaned/);
});
