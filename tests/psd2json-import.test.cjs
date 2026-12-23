'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { safePath, flattenLayers, validateDocument } = require('../psd2json-import.js');

const layer = (overrides = {}) => ({
  name: 'spark', index: 0, namePath: ['spark'], indexPath: [0],
  blendMode: 'normal', set: false, empty: false,
  path: 'spark.png', bounds: [10, 20, 30, 45], ...overrides
});

test('accepts PSD2JSON document metadata and returns canvas dimensions and pixel bounds', () => {
  const result = validateDocument({
    name: 'fixture.psd', size: [1050, 677], resolution: 72,
    options: { flattenOpacity: true, outsideBounds: false },
    layers: [layer()]
  });
  assert.equal(result.width, 1050);
  assert.equal(result.height, 677);
  assert.deepEqual(result.layers[0].bounds, { x: 10, y: 20, width: 20, height: 25 });
});

test('preserves nested PSD2JSON group hierarchy while extracting raster leaves', () => {
  const result = validateDocument({
    size: [100, 100], options: { flattenOpacity: true },
    layers: [{ name: 'UI', index: 0, set: true, blendMode: 'pass through', layers: [layer({ index: 1, name: 'button' })] }]
  });
  assert.deepEqual(result.layers[0].hierarchy, ['UI', 'button']);
});

test('rejects path traversal, absolute paths and non-PNG layer assets', () => {
  for (const path of ['../outside.png', '/absolute.png', 'folder\\evil.png', 'https://x/y.png', 'image.jpg']) {
    assert.throws(() => safePath(path), /unsafe|not a PNG/);
  }
});

test('rejects non-normal Photoshop blend modes instead of silently changing appearance', () => {
  assert.throws(() => validateDocument({
    size: [100, 100], options: { flattenOpacity: true },
    layers: [layer({ blendMode: 'multiply' })]
  }), /Unsupported Photoshop blend mode/);
});

test('rejects unsupported group blend modes rather than silently changing group appearance', () => {
  assert.throws(() => validateDocument({
    size: [100, 100], options: { flattenOpacity: true },
    layers: [{ name: 'FX', index: 0, set: true, blendMode: 'multiply', layers: [layer()] }]
  }), /Unsupported Photoshop blend mode on PSD2JSON group/);
});

test('requires PSD2JSON to bake opacity into the PNG assets', () => {
  assert.throws(() => validateDocument({
    size: [100, 100], options: { flattenOpacity: false },
    layers: [layer()]
  }), /flattenOpacity=true/);
});

test('rejects invalid canvas sizes and excessive pixel counts', () => {
  assert.throws(() => validateDocument({
    size: [0, 100], options: { flattenOpacity: true }, layers: [layer()]
  }), /dimensions/);
  assert.throws(() => validateDocument({
    size: [6000, 6000], options: { flattenOpacity: true }, layers: [layer()]
  }), /25 megapixels/);
});

test('skips PSD2JSON empty layers but rejects raster layers with missing bounds', () => {
  const valid = validateDocument({
    size: [100, 100], options: { flattenOpacity: true },
    layers: [layer({ empty: true, path: null, bounds: [0, 0, 0, 0] }), layer({ index: 1 })]
  });
  assert.equal(valid.layers.length, 1);
  assert.throws(() => validateDocument({
    size: [100, 100], options: { flattenOpacity: true },
    layers: [layer({ bounds: undefined })]
  }), /missing bounds/);
});
