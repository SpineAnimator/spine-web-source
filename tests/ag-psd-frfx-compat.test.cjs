const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const bundlePath = require.resolve('../vendor/ag-psd-14.5.2-frfx-compat.js');
const source = fs.readFileSync(bundlePath, 'utf8');

test('vendored ag-psd compatibility bundle is valid JavaScript', () => {
  assert.doesNotThrow(() => new vm.Script(source, { filename: bundlePath }));
});

test('lfx2 is read even when layer.effects has not been initialized', () => {
  assert.match(source, /addHandler\('lfx2', function \(target\) \{ return true; \}/);
});

test('legacy lrFX is merged instead of replacing FrFX parsed from lfx2', () => {
  assert.match(source, /var legacyEffects = \(0, effectsHelpers_1\.readEffects\)\(reader\);/);
  assert.match(source, /target\.effects = Object\.assign\(\{\}, legacyEffects, target\.effects \|\| \{\}\);/);
});

test('FrFX survives unsupported sibling effect descriptors', () => {
  assert.match(source, /catch \(error\) \{\s*if \(!desc\.FrFX\) throw error;/);
  assert.match(source, /\{ stroke: \[parseFxObject\(desc\.FrFX\)\] \}/);
});
