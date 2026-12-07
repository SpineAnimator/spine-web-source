
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const agPsd = require('../vendor/ag-psd-14.5.2-frfx-compat.js');
const { rasterizeLayerEffects } = require('../layer-effects.js');
const fixtureDir = path.join(__dirname, 'fixtures');
const fixture = JSON.parse(fs.readFileSync(path.join(fixtureDir, 'layer41-control-aa-photoshop.json'), 'utf8'));

agPsd.initializeCanvas(
  () => { throw new Error('Canvas allocation is not expected for this ImageData-only fixture'); },
  undefined,
  (width, height) => ({ width, height, data: new Uint8ClampedArray(width * height * 4) })
);

test('ag-psd and stroke rasterizer match an independent Photoshop antialiased ellipse control', () => {
  const psd = agPsd.readPsd(fs.readFileSync(path.join(fixtureDir, 'layer41-control-aa.psd')), {
    useImageData: true, skipThumbnail: true, skipLayerImageData: false, skipCompositeImageData: true
  });
  const layer = psd.children.find(item => item.name === fixture.layerName);
  assert.ok(layer, 'control layer must be present');
  assert.deepEqual([psd.width, psd.height], fixture.documentSize);
  assert.deepEqual([layer.left, layer.top, layer.right, layer.bottom], fixture.sourceBounds);
  assert.deepEqual([layer.imageData.width, layer.imageData.height], fixture.sourceSize);

  let partialAlpha = 0;
  for (let i = 3; i < layer.imageData.data.length; i += 4) {
    const alpha = layer.imageData.data[i];
    if (alpha > 0 && alpha < 255) partialAlpha++;
  }
  assert.equal(partialAlpha, fixture.partialAlphaSourcePixels);

  const stroke = layer.effects?.stroke?.[0];
  assert.ok(stroke, 'Photoshop FrFX must normalize to effects.stroke[0]');
  assert.equal(stroke.enabled, fixture.stroke.enabled);
  assert.equal(stroke.position, fixture.stroke.position);
  assert.equal(stroke.fillType, fixture.stroke.fillType);
  assert.equal(stroke.blendMode, fixture.stroke.blendMode);
  assert.equal(stroke.opacity, fixture.stroke.opacity);
  assert.equal(stroke.size.value, fixture.stroke.sizePx);
  assert.equal(stroke.size.units, 'Pixels');
  assert.deepEqual([stroke.color.r, stroke.color.g, stroke.color.b], fixture.stroke.color);

  const result = rasterizeLayerEffects({
    width: layer.imageData.width, height: layer.imageData.height,
    data: layer.imageData.data, effects: layer.effects
  });
  assert.deepEqual([result.width, result.height], fixture.referenceSize);
  assert.deepEqual(result.applied, ['stroke']);
  assert.deepEqual(result.unsupported, []);

  const expected = fixture.referenceAlpha.flat();
  assert.equal(expected.length, result.width * result.height);
  let changed = 0, photoshopVisibleMissing = 0, rasterizerOnly = 0, absoluteError = 0, maxError = 0;
  for (let i = 0; i < expected.length; i++) {
    const actual = result.data[i * 4 + 3], reference = expected[i], delta = actual - reference;
    if (delta !== 0) changed++;
    if (reference > 0 && actual === 0) photoshopVisibleMissing++;
    if (reference === 0 && actual > 0) rasterizerOnly++;
    absoluteError += Math.abs(delta);
    maxError = Math.max(maxError, Math.abs(delta));
  }
  const meanAbsoluteAlphaError = absoluteError / expected.length;
  const photoshopCorrespondence = 100 * (1 - meanAbsoluteAlphaError / 255);
  assert.ok(photoshopCorrespondence >= 95, `Photoshop correspondence score: ${photoshopCorrespondence.toFixed(3)}%`);
  assert.ok(changed <= fixture.tolerance.changedAlphaPixels, `changed alpha pixels: ${changed}`);
  assert.ok(photoshopVisibleMissing <= fixture.tolerance.photoshopVisibleMissing, `Photoshop-visible pixels missing: ${photoshopVisibleMissing}`);
  assert.ok(rasterizerOnly <= fixture.tolerance.rasterizerOnly, `rasterizer-only pixels: ${rasterizerOnly}`);
  assert.ok(meanAbsoluteAlphaError <= fixture.tolerance.meanAbsoluteAlphaError, `mean alpha error: ${meanAbsoluteAlphaError}`);
  assert.ok(maxError <= fixture.tolerance.maxAlphaError, `maximum alpha error: ${maxError}`);
});
