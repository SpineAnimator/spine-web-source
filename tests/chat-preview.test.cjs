'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createPreviewAssets } = require('../chat-preview.js');

test('creates browser-loadable object URLs for the complete Spine JSON, atlas and texture set', () => {
  const files = new Map([
    ['skeleton.json', new TextEncoder().encode('{"animations":{"idle":{}}}')],
    ['skeleton.atlas', new TextEncoder().encode('images/body.png\nsize: 2,2\n')],
    ['images/body.png', new Uint8Array([137, 80, 78, 71])],
    ['manifest.json', new TextEncoder().encode('{}')],
  ]);
  const result = createPreviewAssets(files);
  try {
    assert.deepEqual(Object.keys(result.rawDataURIs).sort(), [
      'images/body.png', 'skeleton.atlas', 'skeleton.json'
    ]);
    assert.match(result.rawDataURIs['skeleton.json'], /^blob:/);
    assert.match(result.rawDataURIs['skeleton.atlas'], /^blob:/);
    assert.match(result.rawDataURIs['images/body.png'], /^blob:/);
  } finally {
    result.revoke();
  }
});

test('rejects a ZIP without the required Spine skeleton or atlas', () => {
  assert.throws(() => createPreviewAssets(new Map([
    ['skeleton.json', new Uint8Array([123, 125])]
  ])), /skeleton\.atlas/);
});

test('does not expose arbitrary ZIP entries as player assets', () => {
  const result = createPreviewAssets(new Map([
    ['skeleton.json', new TextEncoder().encode('{"animations":{}}')],
    ['skeleton.atlas', new TextEncoder().encode('')],
    ['manifest.json', new TextEncoder().encode('{}')],
    ['../private.txt', new TextEncoder().encode('secret')],
    ['notes.txt', new TextEncoder().encode('notes')],
  ]));
  try {
    assert.deepEqual(Object.keys(result.rawDataURIs).sort(), ['skeleton.atlas', 'skeleton.json']);
  } finally {
    result.revoke();
  }
});
