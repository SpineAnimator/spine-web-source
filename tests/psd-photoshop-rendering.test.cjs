const test = require('node:test');
const assert = require('node:assert/strict');
const { rasterizeLayerEffects } = require('../layer-effects.js');

function opaqueSquare(size) {
  const data = new Uint8ClampedArray(size * size * 4);
  for (let i = 0; i < size * size; i++) {
    data[i * 4] = 180;
    data[i * 4 + 1] = 180;
    data[i * 4 + 2] = 180;
    data[i * 4 + 3] = 255;
  }
  return data;
}

function changedPixels(before, after) {
  let changed = 0;
  for (let i = 0; i < before.length; i += 4) {
    if (before[i] !== after[i] || before[i + 1] !== after[i + 1] ||
        before[i + 2] !== after[i + 2] || before[i + 3] !== after[i + 3]) changed++;
  }
  return changed;
}

test('rasterizes every enabled Photoshop inner-shadow instance from ag-psd descriptors', () => {
  const input = opaqueSquare(7);
  const result = rasterizeLayerEffects({
    width: 7, height: 7, data: input,
    effects: {
      innerShadow: [
        { enabled: true, size: { units: 'Pixels', value: 2 }, distance: { units: 'Pixels', value: 1 },
          choke: { units: 'Pixels', value: 0 }, angle: 45, opacity: 0.8,
          color: { r: 0, g: 0, b: 0 }, blendMode: 'multiply' },
        { enabled: true, size: { units: 'Pixels', value: 1 }, distance: { units: 'Pixels', value: 0 },
          choke: { units: 'Pixels', value: 0 }, angle: 135, opacity: 0.35,
          color: { r: 20, g: 40, b: 80 }, blendMode: 'multiply' }
      ]
    }
  });
  assert.deepEqual(result.unsupported, []);
  assert.deepEqual(result.applied, ['innerShadow']);
  assert.ok(changedPixels(input, result.data) > 0, 'inner shadows must alter source pixels');
  assert.equal(result.width, 7);
  assert.equal(result.height, 7);
});

test('rasterizes an enabled Photoshop bevel using ag-psd style, lighting and contour fields', () => {
  const input = opaqueSquare(7);
  const result = rasterizeLayerEffects({
    width: 7, height: 7, data: input,
    effects: {
      bevel: {
        enabled: true, style: 'inner bevel', technique: 'smooth', direction: 'up',
        size: { units: 'Pixels', value: 2 }, soften: { units: 'Pixels', value: 0 },
        angle: 45, altitude: 45, strength: 100,
        highlightColor: { r: 255, g: 255, b: 255 }, highlightBlendMode: 'screen', highlightOpacity: 0.8,
        shadowColor: { r: 0, g: 0, b: 0 }, shadowBlendMode: 'multiply', shadowOpacity: 0.8,
        useGlobalLight: false, useTexture: false, useShape: false, range: 50
      }
    }
  });
  assert.deepEqual(result.unsupported, []);
  assert.deepEqual(result.applied, ['bevel']);
  assert.ok(changedPixels(input, result.data) > 0, 'bevel must alter edge lighting');
  assert.equal(result.width, 7);
  assert.equal(result.height, 7);
});

test('rasterizes a closed ag-psd vector mask and clips pixels outside its path', () => {
  const input = opaqueSquare(3);
  const result = rasterizeLayerEffects({
    width: 3, height: 3, data: input,
    vectorMask: {
      disable: false, invert: false, fillStartsWithAllPixels: false,
      paths: [{
        open: false, fillRule: 'non-zero', operation: 'combine',
        knots: [
          { linked: true, points: [0, 0, 0, 0, 2, 0] },
          { linked: true, points: [2, 0, 2, 0, 2, 2] },
          { linked: true, points: [2, 2, 2, 2, 0, 2] },
          { linked: true, points: [0, 2, 0, 2, 0, 0] }
        ]
      }]
    }
  });
  assert.deepEqual(result.unsupported, []);
  assert.deepEqual(result.applied, ['vectorMask']);
  assert.equal(result.data[3], 255, 'inside pixel must remain opaque');
  assert.equal(result.data[(2 * 3 + 2) * 4 + 3], 0, 'outside pixel must become transparent');
});

test('keeps unsupported Photoshop mask geometry fail-closed instead of exporting unmasked pixels', () => {
  const input = opaqueSquare(1);
  const result = rasterizeLayerEffects({
    width: 1, height: 1, data: input,
    vectorMask: { disable: false, paths: [{ open: true, fillRule: 'non-zero', knots: [] }] }
  });
  assert.deepEqual(result.unsupported, ['vectorMask: invalid or unsupported path geometry']);
});


test('keeps feathered vector masks fail-closed until feather rasterization is implemented', () => {
  const result = rasterizeLayerEffects({
    width: 3, height: 3, data: opaqueSquare(3),
    vectorMask: { disable: false, paths: [{
      open: false, fillRule: 'non-zero', operation: 'combine',
      knots: [
        { linked: true, points: [0, 0, 0, 0, 2, 0] },
        { linked: true, points: [2, 0, 2, 0, 2, 2] },
        { linked: true, points: [2, 2, 2, 2, 0, 2] },
        { linked: true, points: [0, 2, 0, 2, 0, 0] }
      ]
    }] },
    vectorMaskFeather: 1
  });
  assert.deepEqual(result.unsupported, ['vectorMask: vector-mask feather is unsupported']);
});
