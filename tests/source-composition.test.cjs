const test=require('node:test');
const assert=require('node:assert/strict');
const {compareRGBA}=require('../source-composition.js');
const {rasterizeLayerEffects}=require('../layer-effects.js');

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

test('composes expanded stroke layers at all PSD edges and clips only beyond the document canvas',()=>{
  const documentWidth=11,documentHeight=9;
  const documentPixels=new Uint8ClampedArray(documentWidth*documentHeight*4);
  const stroke={enabled:true,fillType:'color',blendMode:'normal',position:'outside',
    size:{units:'Pixels',value:2},opacity:1,color:{r:0,g:0,b:0}};
  const topLeftSource=new Uint8ClampedArray(3*3*4);
  topLeftSource[3]=255;
  const bottomRightSource=new Uint8ClampedArray(3*3*4);
  bottomRightSource[(2*3+2)*4+3]=255;
  const layers=[
    {left:0,top:0,result:rasterizeLayerEffects({width:3,height:3,data:topLeftSource,effects:{stroke:[stroke]}})},
    {left:8,top:6,result:rasterizeLayerEffects({width:3,height:3,data:bottomRightSource,effects:{stroke:[stroke]}})}
  ];
  for(const layer of layers){
    const {result,left,top}=layer;
    assert.equal(result.width,7);
    assert.equal(result.height,7);
    for(let y=0;y<result.height;y++)for(let x=0;x<result.width;x++){
      const dx=left+result.offsetX+x,dy=top+result.offsetY+y;
      if(dx<0||dy<0||dx>=documentWidth||dy>=documentHeight)continue;
      const source=(y*result.width+x)*4;
      const target=(dy*documentWidth+dx)*4;
      if(result.data[source+3]>documentPixels[target+3]){
        documentPixels[target]=result.data[source];
        documentPixels[target+1]=result.data[source+1];
        documentPixels[target+2]=result.data[source+2];
        documentPixels[target+3]=result.data[source+3];
      }
    }
  }
  const alphaAt=(x,y)=>documentPixels[(y*documentWidth+x)*4+3];
  assert.equal(alphaAt(0,0),255);
  assert.equal(alphaAt(1,0),255);
  assert.equal(alphaAt(0,1),255);
  assert.equal(alphaAt(2,0),255);
  assert.equal(alphaAt(10,8),255);
  assert.equal(alphaAt(9,8),255);
  assert.equal(alphaAt(10,7),255);
  assert.equal(alphaAt(8,8),255);
  assert.equal(documentPixels.length,11*9*4);
  assert.deepEqual(layers.map(layer=>layer.result.unsupported),[[],[]]);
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
