(function(root){
  'use strict';
  function compareRGBA(reference,candidate,options={}){
    if(!reference||!candidate||reference.length!==candidate.length||reference.length===0||reference.length%4!==0)
      throw new TypeError('RGBA pixel buffers must be non-empty and equal length');
    const meanTolerance=Number.isFinite(options.meanTolerance)?options.meanTolerance:0.02;
    const pixelTolerance=Number.isFinite(options.pixelTolerance)?options.pixelTolerance:0.02;
    const channelTolerance=Number.isFinite(options.channelTolerance)?options.channelTolerance:12;
    let total=0,changed=0;
    const pixels=reference.length/4;
    for(let i=0;i<reference.length;i+=4){
      let max=0;
      const alphaA=reference[i+3]/255,alphaB=candidate[i+3]/255;
      for(let c=0;c<3;c++){
        const delta=Math.abs(reference[i+c]*alphaA-candidate[i+c]*alphaB);
        total+=delta;
        if(delta>max)max=delta;
      }
      const alphaDelta=Math.abs(reference[i+3]-candidate[i+3]);
      total+=alphaDelta;
      if(alphaDelta>max)max=alphaDelta;
      if(max>channelTolerance)changed++;
    }
    const meanAbsoluteError=total/(reference.length*255);
    const changedPixelRatio=changed/pixels;
    return {equivalent:meanAbsoluteError<=meanTolerance&&changedPixelRatio<=pixelTolerance,
      meanAbsoluteError,changedPixelRatio,pixels};
  }
  function applyOpacityToRGBA(pixels,opacity){
    if(!pixels||pixels.length===0||pixels.length%4!==0)
      throw new TypeError('RGBA pixel buffer must be non-empty and divisible by four');
    if(!Number.isFinite(opacity)||opacity<0||opacity>1)
      throw new RangeError('Group opacity must be between 0 and 1');
    const result=new Uint8ClampedArray(pixels.length);
    for(let i=0;i<pixels.length;i+=4){
      result[i]=pixels[i];
      result[i+1]=pixels[i+1];
      result[i+2]=pixels[i+2];
      result[i+3]=Math.round(pixels[i+3]*opacity);
    }
    return result;
  }
  function describeLayerEffects(layers){
    return (Array.isArray(layers)?layers:[]).filter(layer=>
      (Array.isArray(layer.effects)&&layer.effects.length)||(Array.isArray(layer.masks)&&layer.masks.length)
    ).map(layer=>{
      const details=[];
      if(layer.effects?.length)details.push('effects: '+layer.effects.join(', '));
      if(layer.masks?.length)details.push('masks: '+layer.masks.join(', '));
      return String(layer.name||layer.id||'unnamed layer')+' ['+details.join('; ')+']';
    });
  }
  function inspectLayerRendering(layers){
    const blockedLayers=[];
    for(const layer of Array.isArray(layers)?layers:[]){
      if(layer?.renderingBaked===true) continue;
      const effects=Array.isArray(layer?.effects)?layer.effects:[];
      const masks=Array.isArray(layer?.masks)?layer.masks:[];
      if(effects.length||masks.length){
        const details=[];
        if(effects.length)details.push('effects: '+effects.join(', '));
        if(masks.length)details.push('masks: '+masks.join(', '));
        blockedLayers.push(String(layer.name||layer.id||'unnamed layer')+' ['+details.join('; ')+']');
      }
    }
    return {ready:blockedLayers.length===0,blockedLayers};
  }
  function hasOverlappingAlpha(items,canvasWidth,canvasHeight){
    if(!Array.isArray(items)||!Number.isInteger(canvasWidth)||canvasWidth<1||
       !Number.isInteger(canvasHeight)||canvasHeight<1)
      throw new TypeError('Group overlap check requires layers and positive canvas dimensions');
    const normalized=items.map(item=>{
      const width=Number(item?.width),height=Number(item?.height),x=Number(item?.x),y=Number(item?.y);
      if(!Number.isInteger(width)||width<1||!Number.isInteger(height)||height<1||
         !Number.isInteger(x)||!Number.isInteger(y)||!item.data||item.data.length!==width*height*4)
        throw new TypeError('Group overlap layer has invalid bounds or RGBA pixels');
      return {width,height,x,y,data:item.data};
    });
    for(let a=0;a<normalized.length;a++){
      const left=normalized[a];
      for(let b=a+1;b<normalized.length;b++){
        const right=normalized[b];
        const x0=Math.max(0,left.x,right.x),y0=Math.max(0,left.y,right.y);
        const x1=Math.min(canvasWidth,left.x+left.width,right.x+right.width);
        const y1=Math.min(canvasHeight,left.y+left.height,right.y+right.height);
        if(x0>=x1||y0>=y1)continue;
        for(let y=y0;y<y1;y++){
          const leftRow=(y-left.y)*left.width;
          const rightRow=(y-right.y)*right.width;
          for(let x=x0;x<x1;x++){
            const leftAlpha=left.data[(leftRow+x-left.x)*4+3];
            const rightAlpha=right.data[(rightRow+x-right.x)*4+3];
            if(leftAlpha>0&&rightAlpha>0)return true;
          }
        }
      }
    }
    return false;
  }
  const api={compareRGBA,applyOpacityToRGBA,describeLayerEffects,inspectLayerRendering,hasOverlappingAlpha};
  if(typeof module!=='undefined'&&module.exports)module.exports=api;
  if(root)root.SpineSourceComposition=api;
})(typeof globalThis!=='undefined'?globalThis:this);
