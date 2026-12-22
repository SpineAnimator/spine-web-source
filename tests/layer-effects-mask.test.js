'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { rasterizeLayerMask } = require('../layer-effects.js');

function rgba(alphaValues) {
  const data = new Uint8ClampedArray(alphaValues.length * 4);
  alphaValues.forEach((alpha, i) => {
    data[i * 4] = 220; data[i * 4 + 1] = 80; data[i * 4 + 2] = 30;
    data[i * 4 + 3] = alpha;
  });
  return data;
}
function mask(values, width, height, extra = {}) {
  const data = new Uint8ClampedArray(values.length * 4);
  values.forEach((value, i) => {
    data[i * 4] = value; data[i * 4 + 1] = value; data[i * 4 + 2] = value;
    data[i * 4 + 3] = 255;
  });
  return { imageData: { data, width, height }, left: 0, top: 0, ...extra };
}

test('bitmap mask multiplies source alpha: black hides, white reveals, gray is partial', () => {
  const source = rgba([255, 255, 255]);
  const result = rasterizeLayerMask({ data: source, width: 3, height: 1, mask: mask([0, 128, 255], 3, 1) });
  assert.deepEqual(Array.from([result.data[3], result.data[7], result.data[11]]), [0, 128, 255]);
  assert.equal(result.unsupported.length, 0);
});

test('mask bounds and defaultColor are respected outside the bitmap', () => {
  const source = rgba([255, 255, 255]);
  const result = rasterizeLayerMask({
    data: source, width: 3, height: 1,
    mask: mask([255], 1, 1, { left: 1, top: 0, defaultColor: 0 })
  });
  assert.deepEqual(Array.from([result.data[3], result.data[7], result.data[11]]), [0, 255, 0]);
});

test('positionRelativeToLayer offsets mask bounds from layer origin', () => {
  const source = rgba([255, 255, 255]);
  const result = rasterizeLayerMask({
    data: source, width: 3, height: 1, layerLeft: 10, layerTop: 4,
    mask: mask([255], 1, 1, { left: 1, top: 0, positionRelativeToLayer: true, defaultColor: 0 })
  });
  assert.deepEqual(Array.from([result.data[3], result.data[7], result.data[11]]), [0, 255, 0]);
});

test('mask density blends the mask with full visibility', () => {
  const source = rgba([255]);
  const result = rasterizeLayerMask({
    data: source, width: 1, height: 1,
    mask: mask([0], 1, 1, { userMaskDensity: 0.5 })
  });
  assert.equal(result.data[3], 128);
});

test('disabled masks are no-ops and feathered masks are explicitly unsupported', () => {
  const source = rgba([200]);
  const disabled = rasterizeLayerMask({
    data: source, width: 1, height: 1, mask: mask([0], 1, 1, { disabled: true })
  });
  assert.equal(disabled.data[3], 200);
  const feathered = rasterizeLayerMask({
    data: source, width: 1, height: 1, mask: mask([255], 1, 1, { userMaskFeather: 2 })
  });
  assert.ok(feathered.unsupported.some(item => /feather/i.test(item)));
});

test('normalizes 16-bit and float mask samples before applying alpha', () => {
  const source = rgba([255, 255]);
  const sixteenBit = new Uint16Array([0, 0, 0, 65535]);
  const float = new Float32Array([0.5, 0.5, 0.5, 1]);
  const a = rasterizeLayerMask({
    data: source, width: 1, height: 1,
    mask: { imageData: { data: sixteenBit, width: 1, height: 1 } }
  });
  const b = rasterizeLayerMask({
    data: source, width: 1, height: 1,
    mask: { imageData: { data: float, width: 1, height: 1 } }
  });
  assert.equal(a.data[3], 0);
  assert.equal(b.data[3], 128);
});
