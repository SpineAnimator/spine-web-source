[Reading 245 lines from start (total: 245 lines, 0 remaining)]

const test=require('node:test');
const assert=require('node:assert/strict');
const {rasterizeLayerEffects}=require('../layer-effects.js');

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
  }] }});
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

test('rasterizes a solid outside stroke from normalized ag-psd stroke[] data',()=>{
  const input=new Uint8ClampedArray(5*5*4);
  input[(2*5+2)*4+3]=255;
  const result=rasterizeLayerEffects({width:5,height:5,data:input,effects:{stroke:[{
    enabled:true,present:true,fillType:'color',blendMode:'normal',position:'outside',
    size:{units:'Pixels',value:1},opacity:1,color:{r:0,g:0,b:0}
  }]}});
  assert.equal(result.width,7);
  assert.equal(result.height,7);
  assert.equal(result.offsetX,-1);
  assert.equal(result.offsetY,-1);
  assert.equal(result.data[(3*7+3)*4+3],255);
  assert.equal(result.data[(3*7+2)*4+3],255);
  assert.equal(result.data[(0*7+0)*4+3],0);
  assert.deepEqual(result.applied,['stroke']);
  assert.deepEqual(result.unsupported,[]);
});

test('rasterizes an inside stroke without expanding source alpha',()=>{
  const input=new Uint8ClampedArray(5*5*4);
  for(let y=1;y<4;y++)for(let x=1;x<4;x++)input[(y*5+x)*4+3]=255;
  const result=rasterizeLayerEffects({width:5,height:5,data:input,effects:{stroke:[{
    enabled:true,fillType:'color',blendMode:'normal',position:'inside',
    size:{units:'Pixels',value:1},opacity:1,color:{r:255,g:0,b:0}
  }]}});
  assert.equal(result.data[(2*5+2)*4],0);
  assert.equal(result.data[(1*5+1)*4],255);
  assert.equal(result.data[(1*5+1)*4+3],255);
  assert.equal(result.data[(0*5+0)*4+3],0);
  assert.deepEqual(result.unsupported,[]);
});

test('keeps non-pixel, gradient, patterned and non-normal strokes fail-closed',()=>{
  const input=new Uint8ClampedArray([20,40,60,255]);
  const result=rasterizeLayerEffects({width:1,height:1,data:input,effects:{stroke:[
    {enabled:true,fillType:'gradient',blendMode:'normal',position:'outside',size:{units:'Pixels',value:2},opacity:1,color:{r:0,g:0,b:0}},
    {enabled:true,fillType:'color',blendMode:'multiply',position:'outside',size:{units:'Pixels',value:2},opacity:1,color:{r:0,g:0,b:0}},
    {enabled:true,fillType:'color',blendMode:'normal',position:'outside',size:{units:'Points',value:2},opacity:1,color:{r:0,g:0,b:0}}
  ]}});
  assert.deepEqual(Array.from(result.data),Array.from(input));
  assert.equal(result.unsupported.length,3);
  assert.deepEqual(result.applied,[]);
});

test('pads outside stroke pixels and returns the negative source-origin offset',()=>{
  const input=new Uint8ClampedArray(3*3*4);
  input[(1*3+1)*4+3]=255;
  const result=rasterizeLayerEffects({width:3,height:3,data:input,effects:{stroke:[{
    enabled:true,fillType:'color',blendMode:'normal',position:'outside',
    size:{units:'Pixels',value:2},opacity:1,color:{r:0,g:0,b:0}
  }]}});
  assert.equal(result.width,7);
  assert.equal(result.height,7);
  assert.equal(result.offsetX,-2);
  assert.equal(result.offsetY,-2);
  assert.equal(result.data[(3*7+3)*4+3],255);
  assert.equal(result.data[(3*7+1)*4+3],255);
  assert.deepEqual(result.unsupported,[]);
});

test('does not clip a 2px outside stroke around alpha touching the top-left PSD edge',()=>{
  const input=new Uint8ClampedArray(3*3*4);
  input[3]=255;
  const result=rasterizeLayerEffects({width:3,height:3,data:input,effects:{stroke:[{
    enabled:true,fillType:'color',blendMode:'normal',position:'outside',
    size:{units:'Pixels',value:2},opacity:1,color:{r:0,g:0,b:0}
  }]}});
  assert.equal(result.width,7);
  assert.equal(result.height,7);
  assert.equal(result.offsetX,-2);
  assert.equal(result.offsetY,-2);
  const expected=[
    '1111100',
    '1111100',
    '1111100',
    '1111100',
    '1111100',
    '0000000',
    '0000000'
  ];
  assert.equal(result.data[(0*7+1)*4+3],223,'the outer diagonal fringe uses subpixel area coverage');
  const actual=[];
  for(let y=0;y<7;y++){
    let row='';
    for(let x=0;x<7;x++)row+=result.data[(y*7+x)*4+3]>0?'1':'0';
    actual.push(row);
  }
  assert.deepEqual(actual,expected);
  assert.deepEqual(result.unsupported,[]);
});

test('keeps source geometry unchanged for inside-only stroke',()=>{
  const input=new Uint8ClampedArray(3*3*4);
  input[(1*3+1)*4+3]=255;
  const result=rasterizeLayerEffects({width:3,height:3,data:input,effects:{stroke:[{
    enabled:true,fillType:'color',blendMode:'normal',position:'inside',
    size:{units:'Pixels',value:1},opacity:1,color:{r:255,g:0,b:0}
  }]}});
  assert.equal(result.width,3);
  assert.equal(result.height,3);
  assert.equal(result.offsetX,0);
  assert.equal(result.offsetY,0);
});


test('composites an outside stroke behind partially transparent source pixels',()=>{
  const input=new Uint8ClampedArray([200,40,20,255,200,40,20,128]);
  const result=rasterizeLayerEffects({width:2,height:1,data:input,effects:{stroke:[{
    enabled:true,fillType:'color',blendMode:'normal',position:'outside',
    size:{units:'Pixels',value:1},opacity:0.5,color:{r:0,g:0,b:200}
  }]}});
  const p=(1*4+2)*4;
  assert.equal(result.data[p+3],192);
  assert.equal(result.data[p],134);
  assert.equal(result.data[p+1],27);
  assert.equal(result.data[p+2],80);
});

test('reserves cumulative padding for sequential outside strokes',()=>{
  const input=new Uint8ClampedArray(4);
  input[3]=255;
  const result=rasterizeLayerEffects({width:1,height:1,data:input,effects:{stroke:[
    {enabled:true,fillType:'color',blendMode:'normal',position:'outside',size:{units:'Pixels',value:2},opacity:1,color:{r:0,g:0,b:0}},
    {enabled:true,fillType:'color',blendMode:'normal',position:'outside',size:{units:'Pixels',value:3},opacity:1,color:{r:0,g:0,b:0}}
  ]}});
  assert.equal(result.width,11);
  assert.equal(result.height,11);
  assert.equal(result.offsetX,-5);
  assert.equal(result.offsetY,-5);
  assert.equal(result.data[(5*11+0)*4+3],255);
  assert.equal(result.data[(5*11+1)*4+3],255);
});

test('outside stroke applies fractional alpha in the antialiased edge fringe',()=>{
  const input=new Uint8ClampedArray(3*3*4);
  input[(1*3+1)*4+3]=255;
  const result=rasterizeLayerEffects({width:3,height:3,data:input,effects:{stroke:[{
    enabled:true,fillType:'color',blendMode:'normal',position:'outside',
    size:{units:'Pixels',value:1.875},opacity:1,color:{r:0,g:0,b:0}
  }]}});
  const alpha=(x,y)=>result.data[(y*result.width+x)*4+3];
  assert.equal(alpha(5,3),191);
  assert.equal(alpha(4,3),255);
  assert.equal(alpha(6,3),0);
  assert.deepEqual(result.unsupported,[]);
});

test('uses subpixel coverage for the Photoshop-calibrated fractional fringe',()=>{
  const input=new Uint8ClampedArray(3*3*4);
  input[(1*3+1)*4+3]=255;
  const result=rasterizeLayerEffects({width:3,height:3,data:input,effects:{stroke:[{
    enabled:true,fillType:'color',blendMode:'normal',position:'outside',
    size:{units:'Pixels',value:1.875},opacity:1,color:{r:0,g:0,b:0}
  }]}});
  const alpha=(x,y)=>result.data[(y*result.width+x)*4+3];
  assert.equal(alpha(5,3),191);
  assert.equal(alpha(4,3),255);
  assert.equal(alpha(6,3),0);
  assert.deepEqual(result.unsupported,[]);
});

test('suppresses sub-threshold alpha in the outside-stroke fringe',()=>{
  const input=new Uint8ClampedArray(3*3*4);
  input[(1*3+1)*4+3]=30;
  const result=rasterizeLayerEffects({width:3,height:3,data:input,effects:{stroke:[{
    enabled:true,fillType:'color',blendMode:'normal',position:'outside',
    size:{units:'Pixels',value:1.75},opacity:1,color:{r:0,g:0,b:0}
  }]}});
  const alpha=(x,y)=>result.data[(y*result.width+x)*4+3];
  assert.equal(alpha(5,3),0);
  assert.deepEqual(result.unsupported,[]);
});

test('uses subpixel area coverage for rounded outside-stroke corners',()=>{
  const width=20,height=20,input=new Uint8ClampedArray(width*height*4);
  for(let y=0;y<height;y++)for(let x=0;x<width;x++)input[(y*width+x)*4+3]=255;
  const result=rasterizeLayerEffects({width,height,data:input,effects:{stroke:[{
    enabled:true,fillType:'color',blendMode:'normal',position:'outside',
    size:{units:'Pixels',value:5},opacity:1,color:{r:0,g:0,b:0}
  }]}});
  const alpha=(x,y)=>result.data[(y*result.width+x)*4+3];
  // Photoshop 2025 reference from a 20x20 opaque square with the same 5px stroke.
  for(const [x,y,expected] of [[2,0,30],[3,0,135],[4,0,195],[1,1,88],[2,1,239]])
    assert.ok(Math.abs(alpha(x,y)-expected)<=16,`corner alpha at ${x},${y}: expected ${expected}±16, got ${alpha(x,y)}`);
  assert.deepEqual(result.unsupported,[]);
});


test('keeps antialiased source coverage when expanding an outside stroke',()=>{
  const width=12,height=12,input=new Uint8ClampedArray(width*height*4);
  for(let y=3;y<9;y++)for(let x=3;x<9;x++)input[(y*width+x)*4+3]=255;
  for(let x=3;x<9;x++)input[(3*width+x)*4+3]=128;
  const result=rasterizeLayerEffects({width,height,data:input,effects:{stroke:[{
    enabled:true,fillType:'color',blendMode:'normal',position:'outside',
    size:{units:'Pixels',value:5},opacity:1,color:{r:0,g:0,b:0}
  }]}});
  const alpha=(x,y)=>result.data[(y*result.width+x)*4+3];
  assert.ok(alpha(4,4)>0,'subpixel stroke coverage from an antialiased source contour must survive');
  assert.deepEqual(result.unsupported,[]);
});