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
  const api={compareRGBA,applyOpacityToRGBA,describeLayerEffects,inspectLayerRendering};
  if(typeof module!=='undefined'&&module.exports)module.exports=api;
  if(root)root.SpineSourceComposition=api;
})(typeof globalThis!=='undefined'?globalThis:this);
