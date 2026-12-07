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
      for(let c=0;c<4;c++){
        const delta=Math.abs(reference[i+c]-candidate[i+c]);
        total+=delta;
        if(delta>max)max=delta;
      }
      if(max>channelTolerance)changed++;
    }
    const meanAbsoluteError=total/(reference.length*255);
    const changedPixelRatio=changed/pixels;
    return {equivalent:meanAbsoluteError<=meanTolerance&&changedPixelRatio<=pixelTolerance,
      meanAbsoluteError,changedPixelRatio,pixels};
  }
  const api={compareRGBA};
  if(typeof module!=='undefined'&&module.exports)module.exports=api;
  if(root)root.SpineSourceComposition=api;
})(typeof globalThis!=='undefined'?globalThis:this);
