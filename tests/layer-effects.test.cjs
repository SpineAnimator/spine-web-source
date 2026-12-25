const test=require('node:test');
const assert=require('node:assert/strict');
const {rasterizeLayerEffects,applyLayerOpacity}=require('../layer-effects.js');

test('rasterizes an enabled solid fill over source alpha without changing geometry',()=>{
  const input=new Uint8ClampedArray([20,40,60,255,80,100,120,128,1,2,3,0]);
  const result=rasterizeLayerEffects({width:3,height:1,data:input,effects:{solidFill:[{enabled:true,opacity:1,blendMode:'normal',color:{r:10,g:200,b:30}}]}});
  assert.deepEqual(Array.from(result.data),[10,200,30,255,10,200,30,128,1,2,3,0]);
  assert.deepEqual(result.applied,['solidFill']);
  assert.deepEqual(result.unsupported,[]);
});

test('rasterizes a linear gradient overlay using normalized ag-psd stops and preserves alpha',()=>{
  const input=new Uint8ClampedArray([1,2,3,255,4,5,6,128,7,8,9,0]);
  const result=rasterizeLayerEffects({width:3,height:1,data:input,effects:{gradientOverlay:[{
    enabled:true,opacity:1,blendMode:'normal',type:'linear',angle:0,scale:100,reverse:false,
    gradient:{type:'solid',colorStops:[
      {location:0,midpoint:0.5,color:{r:0,g:0,b:0}},
      {location:1,midpoint:0.5,color:{r:200,g:100,b:50}}
    ],opacityStops:[{location:0,midpoint:0.5,opacity:1},{location:1,midpoint:0.5,opacity:1}]}
  }]}});
  assert.deepEqual(Array.from(result.data),[0,0,0,255,100,50,25,128,7,8,9,0]);
  assert.deepEqual(result.applied,['gradientOverlay']);
  assert.deepEqual(result.unsupported,[]);
});

test('does not silently approximate unsupported active effects or blend modes',()=>{
  const input=new Uint8ClampedArray([20,40,60,255]);
  const result=rasterizeLayerEffects({width:1,height:1,data:input,effects:{
    gradientOverlay:[{enabled:true,blendMode:'multiply',type:'radial'}],
    bevel:{enabled:true},dropShadow:[{enabled:false}]
  }});
  assert.deepEqual(Array.from(result.data),Array.from(input));
  assert.deepEqual(result.applied,[]);
  assert.deepEqual(result.unsupported,['gradientOverlay[0]: blendMode=multiply; type=radial; gradient type=missing','bevel']);
});

test('ignores disabled effects and returns an independent pixel buffer',()=>{
  const input=new Uint8ClampedArray([20,40,60,255]);
  const result=rasterizeLayerEffects({width:1,height:1,data:input,effects:{solidFill:[{enabled:false,color:{r:255,g:0,b:0}}]}});
  assert.deepEqual(Array.from(result.data),Array.from(input));
  assert.notEqual(result.data,input);
  assert.deepEqual(result.unsupported,[]);
});

test('rasterizes a drop shadow into an expanded canvas and reports its negative origin',()=>{
  const input=new Uint8ClampedArray(8*6*4);
  for(let y=2;y<4;y++)for(let x=2;x<5;x++){
    const p=(y*8+x)*4;input[p]=240;input[p+1]=180;input[p+2]=40;input[p+3]=255;
  }
  const result=rasterizeLayerEffects({width:8,height:6,data:input,effects:{
    dropShadow:{enabled:true,size:3,distance:5,choke:0,angle:45,opacity:0.65,color:{r:0,g:0,b:0}}
  }});
  assert.ok(result.width>8);
  assert.ok(result.height>6);
  assert.equal(result.data.length,result.width*result.height*4);
  assert.ok(result.offset.x<0&&result.offset.y<0);
  assert.deepEqual(result.applied,['dropShadow']);
  assert.deepEqual(result.unsupported,[]);
});

test("layer opacity scales alpha only and enforces Photoshop 0..255 opacity byte range",()=>{
  const input=new Uint8ClampedArray([120,80,40,255,20,40,60,128]);
  assert.deepEqual(Array.from(applyLayerOpacity(input,2,1,128)),[120,80,40,128,20,40,60,64]);
  assert.throws(()=>applyLayerOpacity(input,2,1,256),/0..255/);
});

test('public app loads PSD2JSON importer and has no legacy PSD parser path',()=>{
  const fs=require('node:fs');
  const app=fs.readFileSync(require('node:path').join(__dirname,'../app.js'),'utf8');
  const html=fs.readFileSync(require('node:path').join(__dirname,'../index.html'),'utf8');
  assert.match(app,/async function parsePSD2JSONFiles\(files\)/);
  assert.match(app,/window\.SpinePSD2JSON/);
  assert.match(app,/importer\.importFiles\(files\)/);
  assert.doesNotMatch(app,/readPsd|agPsd|ag-psd/);
  assert.match(html,/psd2json-import\.js/);
  assert.doesNotMatch(html,/ag-psd|layer-effects\.js/);
});

test('drop-shadow measurements honor pixel units and preserve the editor canvas origin',()=>{
  const data=new Uint8ClampedArray([255,255,255,255]);
  const result=rasterizeLayerEffects({width:1,height:1,data,resolutionScale:300/72,effects:{
    dropShadow:[{enabled:true,size:{value:2,units:'Pixels'},distance:{value:3,units:'Pixels'},
      choke:{value:0,units:'Pixels'},angle:0,opacity:0.65,color:{r:51,g:1,b:0},blendMode:'normal'}]
  }});
  assert.deepEqual(result.unsupported,[]);
  assert.deepEqual(result.offset,{x:-7,y:-7});
  assert.equal(result.width,15);
  assert.equal(result.height,15);
});

test('unitless drop-shadow measurements use the document resolution fallback',()=>{
  const data=new Uint8ClampedArray([255,255,255,255]);
  const result=rasterizeLayerEffects({width:1,height:1,data,resolutionScale:300/72,effects:{
    dropShadow:[{enabled:true,size:2,distance:3,choke:0,angle:0,opacity:0.65,color:{r:51,g:1,b:0},blendMode:'normal'}]
  }});
  assert.deepEqual(result.unsupported,[]);
  assert.deepEqual(result.offset,{x:-23,y:-23});
  assert.equal(result.width,47);
  assert.equal(result.height,47);
});

test('PSD effect scale contributes antialiasing padding for rasterized drop shadows',()=>{
  const data=new Uint8ClampedArray([255,255,255,255]);
  const result=rasterizeLayerEffects({width:1,height:1,data,effects:{
    scale:1,
    dropShadow:[{enabled:true,size:{value:2,units:'Pixels'},distance:{value:3,units:'Pixels'},
      choke:{value:0,units:'Pixels'},angle:4,opacity:0.65,color:{r:51,g:1,b:0},blendMode:'normal'}]
  }});
  assert.deepEqual(result.unsupported,[]);
  assert.deepEqual(result.offset,{x:-8,y:-8});
  assert.equal(result.width,17);
  assert.equal(result.height,17);
});

test('drop-shadow rasterizer accepts numeric wrappers and serialized ag-psd values',()=>{
  const result=rasterizeLayerEffects({width:1,height:1,data:new Uint8ClampedArray([255,255,255,255]),effects:{
    dropShadow:[{enabled:true,size:{value:new Number(2),units:'Pixels'},distance:{value:'3',units:'Pixels'},
      choke:{value:'0',units:'Pixels'},angle:'0',opacity:'0.65',color:{r:'51',g:'1',b:'0'},blendMode:'normal'}]
  }});
  assert.deepEqual(result.unsupported,[]);
  assert.deepEqual(result.offset,{x:-7,y:-7});
  assert.equal(result.width,15);
  assert.equal(result.height,15);
});

test('global light angle controls the drop-shadow direction',()=>{
  const data=new Uint8ClampedArray([255,255,255,255]);
  const result=rasterizeLayerEffects({width:1,height:1,data,globalAngle:133,effects:{
    dropShadow:[{enabled:true,size:{value:0,units:'Pixels'},distance:{value:3,units:'Pixels'},
      choke:{value:0,units:'Pixels'},angle:0,useGlobalLight:true,opacity:1,color:{r:0,g:0,b:0},blendMode:'normal'}]
  }});
  const pad=-result.offset.x;
  const alphaAt=(x,y)=>result.data[(y*result.width+x)*4+3];
  assert.ok(alphaAt(pad+2,pad+2)>0);
  assert.equal(alphaAt(pad-2,pad+2),0);
});

test('drop-shadow choke is spread percentage and blur uses the remaining size',()=>{
  const result=rasterizeLayerEffects({width:1,height:1,data:new Uint8ClampedArray([255,255,255,255]),effects:{
    dropShadow:[{enabled:true,size:{value:10,units:'Pixels'},distance:{value:0,units:'Pixels'},
      choke:{value:50,units:'Pixels'},angle:0,opacity:1,color:{r:0,g:0,b:0},blendMode:'normal'}]
  }});
  assert.deepEqual(result.unsupported,[]);
  assert.deepEqual(result.offset,{x:-12,y:-12});
  assert.equal(result.width,25);
  const pad=-result.offset.x;
  const alphaAt=(x,y)=>result.data[(y*result.width+x)*4+3];
  assert.ok(alphaAt(pad+10,pad)>0);
  assert.equal(alphaAt(pad+11,pad),0);
});

test('fractional drop-shadow spread preserves antialiased edge coverage',()=>{
  const result=rasterizeLayerEffects({width:1,height:1,data:new Uint8ClampedArray([255,255,255,255]),effects:{
    dropShadow:[{enabled:true,size:{value:10,units:'Pixels'},distance:{value:0,units:'Pixels'},
      choke:{value:95,units:'Pixels'},angle:0,opacity:1,color:{r:0,g:0,b:0},blendMode:'normal'}]
  }});
  assert.deepEqual(result.unsupported,[]);
  const pad=-result.offset.x;
  const edgeAlpha=result.data[(pad*result.width+pad+10)*4+3];
  assert.ok(Math.abs(edgeAlpha-128)<=1);
});
