import test from "node:test";
import assert from "node:assert/strict";
import { parseSpineAtlas, findAtlasRegion } from "./atlas.mjs";

test("parses a packed page and untrimmed region metadata", () => {
  const atlas = parseSpineAtlas(`TOTAL_WIN.png
size: 1024, 1024
format: RGBA8888
filter: Linear,Linear
repeat: none
fr
  rotate: false
  xy: 12, 34
  size: 80, 40
  orig: 80, 40
  offset: 0, 0
  index: -1
`);
  assert.equal(atlas.pages.length, 1);
  assert.equal(atlas.regions.length, 1);
  assert.equal(atlas.regions[0].name, "fr");
  assert.deepEqual([atlas.regions[0].x, atlas.regions[0].y, atlas.regions[0].width, atlas.regions[0].height], [12, 34, 80, 40]);
  assert.equal(atlas.regions[0].originalWidth, 80);
});

test("matches a nested Spine path to a unique atlas region by basename", () => {
  const parsed = parseSpineAtlas(`TOTAL_WIN.png
size: 1024, 1024
format: RGBA8888
filter: Linear,Linear
repeat: none
fr
  xy: 1, 2
  size: 8, 9
`);
  const atlas = { file: { name: "total win.atlas" }, parsed };
  const match = findAtlasRegion([atlas], { path: "total win/editable/btn_again/fr", attachment: "fr" });
  assert.equal(match.region.name, "fr");
  assert.equal(match.atlas, atlas);
});

test("prefers exact nested path over duplicate region basenames", () => {
  const parsed = parseSpineAtlas(`sheet.png
size: 256, 256
format: RGBA8888
filter: Linear,Linear
repeat: none
total win/editable/btn_again/fr
  xy: 1, 2
  size: 8, 9
other/fr
  xy: 20, 2
  size: 8, 9
`);
  const result = findAtlasRegion([{ parsed }], { path: "total win/editable/btn_again/fr" });
  assert.equal(result.region.name, "total win/editable/btn_again/fr");
});

test("rejects ambiguous basename matches instead of choosing the wrong texture", () => {
  const parsed = parseSpineAtlas(`sheet.png
size: 256, 256
format: RGBA8888
filter: Linear,Linear
repeat: none
first/fr
  xy: 1, 2
  size: 8, 9
second/fr
  xy: 20, 2
  size: 8, 9
`);
  assert.throws(() => findAtlasRegion([{ parsed }], { path: "total win/editable/btn_again/fr" }), /Ambiguous Spine atlas region/);
});

test("parses rotated and trimmed regions", () => {
  const atlas = parseSpineAtlas(`sheet.png
size: 256, 256
format: RGBA8888
filter: Linear,Linear
repeat: none
rotated
  rotate: 90
  xy: 40, 50
  size: 20, 30
  orig: 34, 24
  offset: 2, 3
`);
  const r = atlas.regions[0];
  assert.equal(r.rotate, 90);
  assert.deepEqual([r.width, r.height, r.originalWidth, r.originalHeight, r.offsetX, r.offsetY], [20, 30, 34, 24, 2, 3]);
});
