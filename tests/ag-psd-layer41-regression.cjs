#!/usr/bin/env node
'use strict';

// Regression gate for the original PSD's Layer 41.
// Usage:
//   PSD_PATH=/secure/path/total_win.psd AG_PSD_ROOT=/path/to/ag-psd-14.5.2 node tests/ag-psd-layer41-regression.cjs
// The PSD is intentionally not committed to this repository.

const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const PSD_PATH = process.env.PSD_PATH;
const AG_PSD_ROOT = process.env.AG_PSD_ROOT;
const EXPECTED_PSD_SHA256 = 'bda149dae179d2ab588f0b93e476dffc9258b902f547edfc1f1f06b1589b36c3';

assert.ok(PSD_PATH, 'PSD_PATH must point to the original, privately-held PSD');
assert.ok(AG_PSD_ROOT, 'AG_PSD_ROOT must point to the extracted ag-psd@14.5.2 package');
assert.ok(fs.existsSync(PSD_PATH), `PSD not found: ${PSD_PATH}`);
assert.ok(fs.existsSync(AG_PSD_ROOT), `ag-psd package not found: ${AG_PSD_ROOT}`);

const before = fs.readFileSync(PSD_PATH);
const actualHash = crypto.createHash('sha256').update(before).digest('hex');
assert.equal(actualHash, EXPECTED_PSD_SHA256, 'Input PSD hash differs from the approved original');

const bundlePath = path.join(AG_PSD_ROOT, 'dist', 'bundle.js');
assert.ok(fs.existsSync(bundlePath), `Missing bundle: ${bundlePath}`);
const agPsd = require(bundlePath);
assert.equal(typeof agPsd.readPsd, 'function', 'ag-psd bundle must export readPsd');

const psd = agPsd.readPsd(before, {
  useImageData: false,
  skipLayerImageData: true,
  skipCompositeImageData: true,
});

function flatten(layers, out = []) {
  for (const layer of layers || []) {
    out.push(layer);
    if (Array.isArray(layer.children)) flatten(layer.children, out);
  }
  return out;
}

const allLayers = flatten(psd.children);
const layer41 = allLayers.find(layer => layer.name === 'Layer 41');
assert.ok(layer41, 'Layer 41 was not found in the parsed PSD');

const effects = layer41.effects;
assert.ok(effects && typeof effects === 'object', 'Layer 41 effects were not decoded');
assert.ok(Array.isArray(effects.stroke), 'Layer 41 stroke effect was not decoded as an array');
const stroke = effects.stroke.find(item => item && item.enabled !== false) || effects.stroke[0];
assert.ok(stroke, 'Layer 41 has no decoded stroke entry');

const color = stroke.color || stroke.solidColor || {};
const rgb = color.rgb || color;
const channel = (value, fallback) => value == null ? fallback : value;
assert.equal(String(stroke.position || stroke.style || '').toLowerCase(), 'outside',
  'Layer 41 stroke must remain outside');
assert.equal(String(stroke.fillType || stroke.type || 'color').toLowerCase(), 'color',
  'Layer 41 stroke must remain a solid-color stroke');
assert.equal(Number(stroke.size ?? stroke.width), 5, 'Layer 41 stroke width must be 5 px');
assert.equal(Number(stroke.opacity), 1, 'Layer 41 stroke opacity must be normalized to 1 (100%)');
assert.equal(String(stroke.blendMode || 'normal').toLowerCase(), 'normal',
  'Layer 41 stroke blend mode must be normal');
assert.equal(Number(channel(rgb.r, 0)), 0, 'Layer 41 stroke red channel must be 0');
assert.equal(Number(channel(rgb.g, 0)), 0, 'Layer 41 stroke green channel must be 0');
assert.equal(Number(channel(rgb.b, 0)), 0, 'Layer 41 stroke blue channel must be 0');

const after = fs.readFileSync(PSD_PATH);
assert.equal(crypto.createHash('sha256').update(after).digest('hex'), actualHash,
  'The source PSD changed during parsing');

console.log(JSON.stringify({
  status: 'passed',
  parser: 'ag-psd@14.5.2',
  layer: 'Layer 41',
  sourceSha256: actualHash,
  stroke: { position: 'outside', color: '#000000', blendMode: 'normal', opacity: 1, widthPx: 5 },
  sourceUnchanged: true,
}, null, 2));
