import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const source = await readFile(new URL("../core.js", import.meta.url), "utf8");
const moduleUrl = "data:text/javascript;base64," + Buffer.from(source).toString("base64");
const { availableRegions, resolveMeshGeometry, getUnambiguousRegionIndex, interpolateMeshInfluences, exportLocalEditorMultiMask } = await import(moduleUrl);

const bones = [{ name: "root" }, { name: "arm", parent: "root" }];
const baseMesh = {
  type: "mesh",
  path: "body",
  uvs: [0, 1, 1, 1, 0.5, 0],
  triangles: [0, 1, 2],
  vertices: [-10, -10, 10, -10, 0, 10]
};
const project = attachments => ({
  bones,
  slots: [{ name: "body-slot", bone: "root" }],
  skins: [{ name: "default", attachments: { "body-slot": attachments } }]
});

test("layer tree includes Region, Mesh and Linked Mesh attachments", () => {
  const choices = availableRegions(project({
    region: { type: "region" },
    mesh: baseMesh,
    linked: { type: "linkedmesh", parent: "mesh" }
  }));
  assert.deepEqual(choices.map(choice => choice.attachmentType), ["region", "mesh", "linkedmesh"]);
});

test("does not auto-select a lone Mesh as though it were a Region", () => {
  assert.equal(getUnambiguousRegionIndex([{
    slot: "body-slot", attachment: "mesh", path: "body",
    attachmentType: "mesh", data: baseMesh
  }]), -1);
  assert.equal(getUnambiguousRegionIndex([{
    slot: "body-slot", attachment: "region", path: "body"
  }]), 0);
});

test("resolves unweighted mesh vertices and triangle indices", () => {
  const json = project({ body: baseMesh });
  const result = resolveMeshGeometry(json, {
    skin: "default", slot: "body-slot", attachment: "body", data: baseMesh
  });
  assert.equal(result.weighted, false);
  assert.deepEqual(result.vertices.map(v => v.influences[0].x), [-10, 10, 0]);
  assert.deepEqual(result.triangles, [0, 1, 2]);
  assert.equal(result.path, "body");
});

test("decodes weighted mesh bone counts, indices, coordinates and weights", () => {
  const weighted = {
    ...baseMesh,
    bones: [2, 0, 1, 1, 1, 1, 1],
    vertices: [-10, -10, 0.25, -8, -8, 0.75, 10, -10, 1, 0, 10, 1]
  };
  const result = resolveMeshGeometry(project({ weighted }), {
    skin: "default", slot: "body-slot", attachment: "weighted", data: weighted
  });
  assert.equal(result.weighted, true);
  assert.deepEqual(result.vertices[0].influences, [
    { boneIndex: 0, x: -10, y: -10, weight: 0.25 },
    { boneIndex: 1, x: -8, y: -8, weight: 0.75 }
  ]);
});

test("linked mesh inherits parent geometry but may override texture path", () => {
  const linked = { type: "linkedmesh", source: "base", path: "alternate-body", skin: "default", timelines: true };
  const json = project({ base: baseMesh, linked });
  const result = resolveMeshGeometry(json, {
    skin: "default", slot: "body-slot", attachment: "linked", data: linked
  });
  assert.equal(result.linked, true);
  assert.equal(result.deform, true);
  assert.equal(result.path, "alternate-body");
  assert.equal(result.sourceAttachment, "base");
});

test("rejects missing linked-mesh parents and malformed triangle indices", () => {
  const linked = { type: "linkedmesh", parent: "missing" };
  assert.throws(() => resolveMeshGeometry(project({ linked }), {
    skin: "default", slot: "body-slot", attachment: "linked", data: linked
  }), /parent is missing|Linked Mesh parent is missing/);
  const malformed = { ...baseMesh, triangles: [0, 1, 9] };
  assert.throws(() => resolveMeshGeometry(project({ malformed }), {
    skin: "default", slot: "body-slot", attachment: "malformed", data: malformed
  }), /triangle indices/);
});

test("rejects weighted vertices whose bone indices are outside the skeleton", () => {
  const malformed = {
    ...baseMesh,
    bones: [1, 99, 1, 1, 1],
    vertices: [-10, -10, 1, 10, -10, 1, 0, 10, 1]
  };
  assert.throws(() => resolveMeshGeometry(project({ malformed }), {
    skin: "default", slot: "body-slot", attachment: "malformed", data: malformed
  }), /weighted Mesh vertex influence/);
});

test("linked mesh without skin resolves its parent from the default skin", () => {
  const json = {
    bones,
    slots: [{ name: "body-slot", bone: "root" }],
    skins: [
      { name: "default", attachments: { "body-slot": { base: baseMesh } } },
      { name: "alternate", attachments: { "body-slot": {
        linked: { type: "linkedmesh", source: "base" }
      } } }
    ]
  };
  const linked = json.skins[1].attachments["body-slot"].linked;
  const result = resolveMeshGeometry(json, {
    skin: "alternate", slot: "body-slot", attachment: "linked", data: linked
  });
  assert.equal(result.sourceSkin, "default");
  assert.equal(result.sourceAttachment, "base");
  assert.equal(result.deform, true);
});

test("weighted clipping interpolation preserves more than four bone influences", () => {
  const vertices = Array.from({ length: 3 }, (_, vertex) => ({
    influences: Array.from({ length: 6 }, (_, bone) => ({
      boneIndex: bone, x: vertex * 10 + bone, y: vertex * 20 + bone, weight: 1 / 6
    }))
  }));
  const result = interpolateMeshInfluences(vertices, [0, 1, 2], [1 / 3, 1 / 3, 1 / 3], 0);
  assert.equal(result.length, 6);
  assert.ok(Math.abs(result.reduce((sum, item) => sum + item.weight, 0) - 1) < 1e-9);
});


test("Spine 4.3 Linked Mesh resolves source from a different slot", () => {
  const json = {
    bones,
    slots: [{ name: "body-slot", bone: "root" }, { name: "source-slot", bone: "arm" }],
    skins: [{ name: "default", attachments: {
      "body-slot": { linked: { type: "linkedmesh", source: "base", slot: "source-slot", path: "alternate" } },
      "source-slot": { base: baseMesh }
    } }]
  };
  const linked = json.skins[0].attachments["body-slot"].linked;
  const result = resolveMeshGeometry(json, {
    skin: "default", slot: "body-slot", attachment: "linked", data: linked
  });
  assert.equal(result.sourceSlot, "source-slot");
  assert.equal(result.sourceAttachment, "base");
  assert.equal(result.path, "alternate");
  assert.equal(result.vertices.length, 3);
});

test("Spine 4.3 Linked Mesh with timelines disabled does not inherit deform", () => {
  const linked = { type: "linkedmesh", source: "base", timelines: false };
  const result = resolveMeshGeometry(project({ base: baseMesh, linked }), {
    skin: "default", slot: "body-slot", attachment: "linked", data: linked
  });
  assert.equal(result.deform, false);
});


test("selection tree deduplication preserves same attachment across different skins", async () => {
  const { uniqueRegionChoices } = await import(moduleUrl);
  const choices = [
    { skin: "default", slot: "body-slot", attachment: "body", path: "body", marker: 1 },
    { skin: "red", slot: "body-slot", attachment: "body", path: "body", marker: 2 },
    { skin: "default", slot: "body-slot", attachment: "body", path: "body", marker: 3 }
  ];
  assert.deepEqual(uniqueRegionChoices(choices).map(choice => choice.marker), [1, 2]);
});


test("weighted clipping export preserves six bone influences per vertex", () => {
  const manyBones = Array.from({ length: 6 }, (_, index) => ({ name: "bone-" + index }));
  const json = {
    bones: manyBones,
    slots: [{ name: "body-slot", bone: "bone-0", attachment: "body" }],
    skins: [{ name: "default", attachments: { "body-slot": { body: { type: "mesh" } } } }]
  };
  const weightedVertices = Array.from({ length: 3 }, () => ({
    influences: manyBones.map((_, boneIndex) => ({
      boneIndex, x: boneIndex + 1, y: boneIndex + 2, weight: 1 / 6
    }))
  }));
  const result = exportLocalEditorMultiMask(
    json, ["body-slot"], [[0, 0], [10, 0], [0, 10]],
    "bone-0", "body-slot", "body-slot", weightedVertices
  );
  const clip = result.json.skins[0].attachments[result.clippingSlot].clip;
  assert.equal(clip.vertexCount, 3);
  let cursor = 0;
  for (let vertex = 0; vertex < clip.vertexCount; vertex++) {
    const influenceCount = clip.vertices[cursor++];
    assert.equal(influenceCount, 6);
    cursor += influenceCount * 4;
  }
  assert.equal(cursor, clip.vertices.length);
});
