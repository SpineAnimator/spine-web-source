const test=require('node:test');
const assert=require('node:assert/strict');
const {compareRGBA}=require('../source-composition.js');

test('accepts a pixel-identical PSD layer reconstruction',()=>{
  const pixels=new Uint8ClampedArray([255,0,0,255,0,255,0,255]);
  const result=compareRGBA(pixels,pixels);
  assert.equal(result.equivalent,true);
  assert.equal(result.meanAbsoluteError,0);
});

test('rejects a PSD reconstruction that drops layer effects or adjustment rendering',()=>{
  const composite=new Uint8ClampedArray(64*4);
  const flattenedLayers=new Uint8ClampedArray(64*4);
  for(let i=0;i<64;i++){
    composite.set([120,45,210,255],i*4);
    flattenedLayers.set([70,70,70,255],i*4);
  }
  const result=compareRGBA(composite,flattenedLayers);
  assert.equal(result.equivalent,false);
  assert.ok(result.meanAbsoluteError>0.02);
  assert.ok(result.changedPixelRatio>0.02);
});

test('tolerates small anti-aliasing differences without hiding structural losses',()=>{
  const reference=new Uint8ClampedArray(100*4);
  const candidate=new Uint8ClampedArray(100*4);
  for(let i=0;i<100;i++){
    reference.set([100,100,100,255],i*4);
    candidate.set([103,102,101,255],i*4);
  }
  assert.equal(compareRGBA(reference,candidate).equivalent,true);
});
