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

test('reports the exact source layers carrying Photoshop effects and masks',()=>{
  const {describeLayerEffects}=require('../source-composition.js');
  const summary=describeLayerEffects([
    {id:'Layer_41',name:'Layer 41',effects:['gradientOverlay','bevel'],masks:[]},
    {id:'button',name:'Rounded Rectangle 1 copy',effects:['stroke','solidFill'],masks:['vectorMask']},
    {id:'rays',name:'Layer 22 copy 4',effects:[],masks:['userMask']},
    {id:'stars',name:'Layer 24',effects:[],masks:[]}
  ]);
  assert.deepEqual(summary,[
    'Layer 41 [effects: gradientOverlay, bevel]',
    'Rounded Rectangle 1 copy [effects: stroke, solidFill; masks: vectorMask]',
    'Layer 22 copy 4 [masks: userMask]'
  ]);
});


test('blocks PSD layers with effects or masks until their pixels are rasterized',()=>{
  const {inspectLayerRendering}=require('../source-composition.js');
  const result=inspectLayerRendering([
    {id:'title',name:'Title',effects:['gradientOverlay','bevel'],masks:[]},
    {id:'rays',name:'Rays',effects:[],masks:['userMask']}
  ]);
  assert.equal(result.ready,false);
  assert.deepEqual(result.blockedLayers,['Title [effects: gradientOverlay, bevel]','Rays [masks: userMask]']);
});

test('allows plain raster layers with no pending Photoshop rendering features',()=>{
  const {inspectLayerRendering}=require('../source-composition.js');
  const result=inspectLayerRendering([{id:'stars',name:'Stars',effects:[],masks:[]}]);
  assert.equal(result.ready,true);
  assert.deepEqual(result.blockedLayers,[]);
});

test('allows a styled layer only after the parser pipeline marks its rendering as baked',()=>{
  const {inspectLayerRendering}=require('../source-composition.js');
  const result=inspectLayerRendering([{id:'button',name:'Button',effects:['solidFill'],masks:[],renderingBaked:true}]);
  assert.equal(result.ready,true);
  assert.deepEqual(result.blockedLayers,[]);
});

test('applies isolated group opacity after child layers have been composited',()=>{
  const {applyOpacityToRGBA}=require('../source-composition.js');
  // Two opaque child pixels have already been composited into one opaque group pixel.
  const overlappedGroup=new Uint8ClampedArray([128,64,32,255]);
  const result=applyOpacityToRGBA(overlappedGroup,0.5);
  assert.deepEqual(Array.from(result),[128,64,32,128]);
  // Applying 50% to each overlapping child instead would produce 75% alpha.
  const independentlyFadedAlpha=255*0.5+(255*0.5)*(1-0.5);
  assert.equal(Math.round(independentlyFadedAlpha),191);
  assert.equal(result[3],128);
});

test('rejects invalid isolated group opacity values',()=>{
  const {applyOpacityToRGBA}=require('../source-composition.js');
  assert.throws(()=>applyOpacityToRGBA(new Uint8ClampedArray([0,0,0,255]),1.5),/opacity/);
});


test('preserves separate child layers when their visible alpha pixels do not overlap',()=>{
  const {hasOverlappingAlpha}=require('../source-composition.js');
  const left={width:2,height:1,x:0,y:0,data:new Uint8ClampedArray([255,0,0,255,255,0,0,0])};
  const right={width:2,height:1,x:0,y:0,data:new Uint8ClampedArray([0,0,0,0,0,255,0,255])};
  assert.equal(hasOverlappingAlpha([left,right],2,1),false);
});

test('requires isolated group flattening when child alpha pixels overlap',()=>{
  const {hasOverlappingAlpha}=require('../source-composition.js');
  const first={width:2,height:1,x:0,y:0,data:new Uint8ClampedArray([255,0,0,255,0,0,0,0])};
  const second={width:2,height:1,x:0,y:0,data:new Uint8ClampedArray([0,0,255,128,0,0,0,0])};
  assert.equal(hasOverlappingAlpha([first,second],2,1),true);
});

test('detects overlap using translated layer bounds, not local pixel coordinates',()=>{
  const {hasOverlappingAlpha}=require('../source-composition.js');
  const first={width:1,height:1,x:0,y:0,data:new Uint8ClampedArray([255,0,0,255])};
  const touching={width:1,height:1,x:1,y:0,data:new Uint8ClampedArray([0,0,255,255])};
  const overlapping={width:1,height:1,x:0,y:0,data:new Uint8ClampedArray([0,0,255,255])};
  assert.equal(hasOverlappingAlpha([first,touching],2,1),false);
  assert.equal(hasOverlappingAlpha([first,overlapping],2,1),true);
});
