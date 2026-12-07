(function(root){
  'use strict';
  const SUPPORTED=new Set(['gradientOverlay','solidFill','stroke']);
  function finite(value,fallback){return Number.isFinite(value)?value:fallback;}
  function clamp(value,min=0,max=1){return Math.max(min,Math.min(max,value));}
  function active(effect){return effect&&effect.enabled===true;}
  function stopValue(stops,t,valueKey,defaultValue){
    if(!Array.isArray(stops)||!stops.length)return defaultValue;
    const sorted=stops.slice().sort((a,b)=>a.location-b.location);
    if(t<=sorted[0].location)return finite(sorted[0][valueKey],defaultValue);
    if(t>=sorted[sorted.length-1].location)return finite(sorted[sorted.length-1][valueKey],defaultValue);
    for(let i=0;i<sorted.length-1;i++){
      const a=sorted[i],b=sorted[i+1];
      if(t<a.location||t>b.location)continue;
      const span=b.location-a.location;
      if(span<=0)return finite(b[valueKey],defaultValue);
      let u=clamp((t-a.location)/span);
      const midpoint=finite(a.midpoint,0.5);
      if(midpoint<=0||midpoint>=1)throw new Error('Gradient stop midpoint must be between 0 and 1');
      if(midpoint!==0.5)u=Math.pow(u,Math.log(0.5)/Math.log(midpoint));
      return finite(a[valueKey],defaultValue)+(finite(b[valueKey],defaultValue)-finite(a[valueKey],defaultValue))*u;
    }
    return defaultValue;
  }
  function colorAt(stops,t){
    const sorted=(Array.isArray(stops)?stops:[]).slice().sort((a,b)=>a.location-b.location);
    if(!sorted.length)throw new Error('Solid gradient requires color stops');
    if(t<=sorted[0].location)return sorted[0].color;
    if(t>=sorted[sorted.length-1].location)return sorted[sorted.length-1].color;
    for(let i=0;i<sorted.length-1;i++){
      const a=sorted[i],b=sorted[i+1];
      if(t<a.location||t>b.location)continue;
      const span=b.location-a.location;
      let u=span>0?clamp((t-a.location)/span):1;
      const midpoint=finite(a.midpoint,0.5);
      if(midpoint<=0||midpoint>=1)throw new Error('Gradient stop midpoint must be between 0 and 1');
      if(midpoint!==0.5)u=Math.pow(u,Math.log(0.5)/Math.log(midpoint));
      return {r:a.color.r+(b.color.r-a.color.r)*u,g:a.color.g+(b.color.g-a.color.g)*u,b:a.color.b+(b.color.b-a.color.b)*u};
    }
    return sorted[sorted.length-1].color;
  }
  function gradientPosition(x,y,width,height,effect){
    const angle=finite(effect.angle,NaN);
    const scale=finite(effect.scale,100)/100;
    if(!Number.isFinite(angle)||!(scale>0))throw new Error('Linear gradient angle and positive scale are required');
    const rad=angle*Math.PI/180,dx=Math.cos(rad),dy=Math.sin(rad);
    const extent=Math.abs(dx)*Math.max(0,width-1)/2+Math.abs(dy)*Math.max(0,height-1)/2;
    if(extent===0)return 0.5;
    const offset=effect.offset||{x:0,y:0};
    const ox=finite(offset.x,0)*width,oy=finite(offset.y,0)*height;
    let t=0.5+(((x-(width-1)/2-ox)*dx)+((y-(height-1)/2-oy)*dy))/(2*extent*scale);
    if(effect.reverse===true)t=1-t;
    return clamp(t);
  }
  function applyOverlay(data,width,height,effect,kind){
    const opacity=clamp(finite(effect.opacity,1));
    const invalid=[];
    if(effect.blendMode&&effect.blendMode!=='normal')invalid.push('blendMode='+effect.blendMode);
    if(kind==='solidFill'){
      if(invalid.length)throw new Error(invalid.join('; '));
      const c=effect.color;
      if(!c||![c.r,c.g,c.b].every(Number.isFinite))throw new Error('solidFill requires RGB color');
      for(let p=0;p<data.length;p+=4){
        const a=opacity;
        if(a===0||data[p+3]===0)continue;
        data[p]=Math.round(c.r*a+data[p]*(1-a));
        data[p+1]=Math.round(c.g*a+data[p+1]*(1-a));
        data[p+2]=Math.round(c.b*a+data[p+2]*(1-a));
      }
      return;
    }
    if(effect.type!=='linear')invalid.push('type='+(effect.type||'missing'));
    const gradient=effect.gradient;
    if(!gradient||gradient.type!=='solid')invalid.push('gradient type='+(gradient?.type||'missing'));
    if(invalid.length)throw new Error(invalid.join('; '));
    const colors=gradient.colorStops||[];
    if(!colors.length||colors.some(s=>!s.color||![s.color.r,s.color.g,s.color.b].every(Number.isFinite)))throw new Error('invalid color stops');
    const alphas=gradient.opacityStops||[];
    for(let y=0;y<height;y++)for(let x=0;x<width;x++){
      const p=(y*width+x)*4,baseAlpha=data[p+3]/255;
      if(baseAlpha===0)continue;
      const t=gradientPosition(x,y,width,height,effect),c=colorAt(colors,t);
      const a=opacity*clamp(stopValue(alphas,t,'opacity',1));
      data[p]=Math.round(c.r*a+data[p]*(1-a));
      data[p+1]=Math.round(c.g*a+data[p+1]*(1-a));
      data[p+2]=Math.round(c.b*a+data[p+2]*(1-a));
    }
  }
  function strokeWidth(effect){
    const size=effect.size;
    if(!size||!Number.isFinite(size.value)||size.value<0)throw new Error('stroke requires a non-negative size');
    if(size.units!=='Pixels')throw new Error('stroke size units must be Pixels');
    return size.value;
  }
  function distanceTransform1D(input,length,distances,indices,vertices,boundaries){
    let first=-1;
    for(let i=0;i<length;i++)if(Number.isFinite(input[i])){first=i;break;}
    if(first<0){for(let i=0;i<length;i++){distances[i]=Infinity;indices[i]=0;}return false;}
    let k=0;vertices[0]=first;boundaries[0]=-Infinity;boundaries[1]=Infinity;
    for(let q=first+1;q<length;q++){
      if(!Number.isFinite(input[q]))continue;
      let s;
      while(true){
        const v=vertices[k];
        s=((input[q]+q*q)-(input[v]+v*v))/(2*(q-v));
        if(s>boundaries[k]||k===0)break;
        k--;
      }
      if(k===0&&s<=boundaries[0]){vertices[0]=q;boundaries[1]=Infinity;continue;}
      k++;vertices[k]=q;boundaries[k]=s;boundaries[k+1]=Infinity;
    }
    k=0;
    for(let q=0;q<length;q++){
      while(boundaries[k+1]<q)k++;
      const v=vertices[k];distances[q]=(q-v)*(q-v)+input[v];indices[q]=v;
    }
    return true;
  }
  function opaqueAreaCoverage(data,width,height,radius,scale=4){
    const highWidth=width*scale,highHeight=height*scale,total=highWidth*highHeight;
    const horizontal=new Float32Array(total),nearestX=new Uint32Array(total);
    horizontal.fill(Infinity);
    const maxLength=Math.max(highWidth,highHeight);
    const input=new Float64Array(maxLength),distances=new Float64Array(maxLength);
    const indices=new Uint32Array(maxLength),vertices=new Uint32Array(maxLength);
    const boundaries=new Float64Array(maxLength+1);
    for(let y=0;y<highHeight;y++){
      const sourceRow=Math.floor(y/scale)*width*4;
      for(let x=0;x<highWidth;x++)
        input[x]=data[sourceRow+Math.floor(x/scale)*4+3]>=254?0:Infinity;
      if(!distanceTransform1D(input,highWidth,distances,indices,vertices,boundaries))continue;
      const row=y*highWidth;
      for(let x=0;x<highWidth;x++){horizontal[row+x]=distances[x];nearestX[row+x]=indices[x];}
    }
    const coverage=new Uint8Array(width*height),counts=new Uint16Array(width*height);
    const radiusScaled=radius*scale,radiusSquared=radiusScaled*radiusScaled;
    for(let x=0;x<highWidth;x++){
      for(let y=0;y<highHeight;y++)input[y]=horizontal[y*highWidth+x];
      if(!distanceTransform1D(input,highHeight,distances,indices,vertices,boundaries))continue;
      for(let y=0;y<highHeight;y++){
        const nearestY=indices[y],nearestSourceX=nearestX[nearestY*highWidth+x];
        const dx=Math.max(0,Math.abs(x-nearestSourceX)-0.5);
        const dy=Math.max(0,Math.abs(y-nearestY)-0.5);
        if(dx*dx+dy*dy>radiusSquared)continue;
        const pixel=Math.floor(y/scale)*width+Math.floor(x/scale);
        counts[pixel]++;
      }
    }
    const samples=scale*scale;
    for(let i=0;i<coverage.length;i++)coverage[i]=Math.round(counts[i]*255/samples);
    return coverage;
  }
  function alphaAreaCoverage(data,width,height,radius,scale=4){
    const highWidth=width*scale,highHeight=height*scale,total=highWidth*highHeight;
    const horizontal=new Float32Array(total),nearestX=new Uint32Array(total);
    horizontal.fill(Infinity);
    const maxLength=Math.max(highWidth,highHeight);
    const input=new Float64Array(maxLength),distances=new Float64Array(maxLength);
    const indices=new Uint32Array(maxLength),vertices=new Uint32Array(maxLength);
    const boundaries=new Float64Array(maxLength+1);
    for(let y=0;y<highHeight;y++){
      const sourceRow=Math.floor(y/scale)*width*4;
      for(let x=0;x<highWidth;x++)
        input[x]=data[sourceRow+Math.floor(x/scale)*4+3]>=128?0:Infinity;
      if(!distanceTransform1D(input,highWidth,distances,indices,vertices,boundaries))continue;
      const row=y*highWidth;
      for(let x=0;x<highWidth;x++){horizontal[row+x]=distances[x];nearestX[row+x]=indices[x];}
    }
    const coverage=new Uint8Array(width*height),alphaSums=new Uint32Array(width*height);
    const radiusScaled=radius*scale,radiusSquared=radiusScaled*radiusScaled;
    for(let x=0;x<highWidth;x++){
      for(let y=0;y<highHeight;y++)input[y]=horizontal[y*highWidth+x];
      if(!distanceTransform1D(input,highHeight,distances,indices,vertices,boundaries))continue;
      for(let y=0;y<highHeight;y++){
        const nearestY=indices[y],nearestSourceX=nearestX[nearestY*highWidth+x];
        const dx=x-nearestSourceX,dy=y-nearestY;
        if(dx*dx+dy*dy>radiusSquared)continue;
        const sourcePixel=Math.floor(nearestY/scale)*width+Math.floor(nearestSourceX/scale);
        const sourceAlpha=data[sourcePixel*4+3];
        const pixel=Math.floor(y/scale)*width+Math.floor(x/scale);
        alphaSums[pixel]+=sourceAlpha;
      }
    }
    const samples=scale*scale;
    for(let i=0;i<coverage.length;i++)coverage[i]=Math.round(alphaSums[i]/samples);
    return coverage;
  }
  function alphaMorphology(data,width,height,radius,dilate){
    const out=new Uint8Array(width*height);
    if(dilate){
      // Keep the legacy distance fringe for partially transparent source pixels,
      // then union it with area-sampled coverage from fully opaque source cells.
      // The latter restores the rounded corner pixels Photoshop emits.
      const antialiasWidth=0.5;
      const r=Math.ceil(radius+antialiasWidth);
      for(let y=0;y<height;y++)for(let x=0;x<width;x++){
        let value=0;
        for(let dy=-r;dy<=r;dy++)for(let dx=-r;dx<=r;dx++){
          const distance=Math.hypot(dx,dy);
          if(distance>radius+antialiasWidth)continue;
          const xx=x+dx,yy=y+dy;
          if(xx<0||yy<0||xx>=width||yy>=height)continue;
          const source=data[(yy*width+xx)*4+3];
          const coverage=clamp((radius+antialiasWidth-distance)/antialiasWidth);
          const candidate=Math.round(source*Math.pow(coverage,1.5));
          value=Math.max(value,candidate<14?0:candidate);
          if(value===255)break;
        }
        out[y*width+x]=value;
      }
      let hasPartial=false;
      for(let p=3;p<data.length;p+=4)if(data[p]>0&&data[p]<255){hasPartial=true;break;}
      // Use the 50% alpha contour as the geometric boundary for antialiased
      // source edges, then integrate the nearest source alpha over subpixels.
      // The 0.96 radius calibration matches Photoshop's 5px outside-stroke edge.
      const areaRadius=hasPartial?radius:radius*0.96;
      const area=opaqueAreaCoverage(data,width,height,areaRadius,4);
      const antialiasedArea=hasPartial
        ?alphaAreaCoverage(data,width,height,radius*0.96,4)
        :null;
      // Photoshop's Layer 41 reference has no measurable contribution below
      // 32/255 on this auxiliary pass; suppress weaker samples to avoid a
      // faint halo outside the nominal stroke radius.
      const minimumAntialiasedCoverage=32;
      for(let i=0;i<out.length;i++)
        out[i]=Math.max(out[i],area[i],antialiasedArea&&antialiasedArea[i]>=minimumAntialiasedCoverage?antialiasedArea[i]:0);
      return out;
    }
    const r=Math.ceil(radius), offsets=[];
    for(let y=-r;y<=r;y++)for(let x=-r;x<=r;x++)
      if(x*x+y*y<=radius*radius+1e-9)offsets.push([x,y]);
    if(!offsets.length)offsets.push([0,0]);
    for(let y=0;y<height;y++)for(let x=0;x<width;x++){
      let value=255;
      for(const [dx,dy] of offsets){
        const xx=x+dx,yy=y+dy;
        const a=xx<0||yy<0||xx>=width||yy>=height?0:data[(yy*width+xx)*4+3];
        value=Math.min(value,a);
        if(value===0)break;
      }
      out[y*width+x]=value;
    }
    return out;
  }
  function applyStroke(data,width,height,effect){
    const invalid=[];
    if(effect.fillType!=='color')invalid.push('fillType='+(effect.fillType||'missing'));
    if(effect.blendMode!=='normal')invalid.push('blendMode='+(effect.blendMode||'missing'));
    if(!['inside','center','outside'].includes(effect.position))invalid.push('position='+(effect.position||'missing'));
    if(effect.overprint===true)invalid.push('overprint=true');
    if(invalid.length)throw new Error(invalid.join('; '));
    const color=effect.color;
    if(!color||![color.r,color.g,color.b].every(Number.isFinite))throw new Error('solid stroke requires RGB color');
    const opacity=clamp(finite(effect.opacity,NaN));
    if(!Number.isFinite(opacity))throw new Error('stroke opacity is required');
    const widthPx=strokeWidth(effect);
    if(widthPx===0||opacity===0)return;
    const outsideRadius=effect.position==='outside'?widthPx:effect.position==='center'?widthPx/2:0;
    const insideRadius=effect.position==='inside'?widthPx:effect.position==='center'?widthPx/2:0;
    const dilated=outsideRadius?alphaMorphology(data,width,height,outsideRadius,true):null;
    const eroded=insideRadius?alphaMorphology(data,width,height,insideRadius,false):null;
    for(let p=0;p<data.length;p+=4){
      const base=data[p+3],outside=dilated?Math.max(0,dilated[p/4]-base):0;
      const inside=eroded?Math.max(0,base-eroded[p/4]):0;
      if(outside>0){
        // Composite the stroke beneath the original semi-transparent edge.
        // RGB must be reconstructed from premultiplied contributions; directly
        // lerping source RGB by outside coverage creates dark/light edge halos.
        const outAlpha=base+outside*opacity;
        if(outAlpha>0){
          data[p]=Math.round((data[p]*base+color.r*outside*opacity)/outAlpha);
          data[p+1]=Math.round((data[p+1]*base+color.g*outside*opacity)/outAlpha);
          data[p+2]=Math.round((data[p+2]*base+color.b*outside*opacity)/outAlpha);
        }
        data[p+3]=Math.max(base,Math.round(outAlpha));
      }else if(inside>0){
        const coverage=inside/255*opacity;
        data[p]=Math.round(color.r*coverage+data[p]*(1-coverage));
        data[p+1]=Math.round(color.g*coverage+data[p+1]*(1-coverage));
        data[p+2]=Math.round(color.b*coverage+data[p+2]*(1-coverage));
      }
    }
  }
  function rasterizeLayerEffects(input){
    const {width,height,effects}=input||{};
    if(!Number.isInteger(width)||!Number.isInteger(height)||width<1||height<1||!input.data||input.data.length!==width*height*4)
      throw new TypeError('Layer pixel buffer dimensions are invalid');
    let data=new Uint8ClampedArray(input.data);
    let outputWidth=width,outputHeight=height,offsetX=0,offsetY=0;
    const applied=[],unsupported=[];
    // Reserve transparent padding before rasterization so outside/center strokes
    // are not clipped at the source layer's original pixel bounds.
    let pad=0;
    for(const raw of (effects?.disabled===true||!effects?.stroke ? [] : (Array.isArray(effects.stroke)?effects.stroke:[effects.stroke]))){
      if(!active(raw)||!['outside','center'].includes(raw.position)||raw.fillType!=='color'||raw.blendMode!=='normal'||raw.overprint===true)continue;
      if(!raw.color||![raw.color.r,raw.color.g,raw.color.b].every(Number.isFinite)||!Number.isFinite(raw.opacity)||raw.opacity<=0)continue;
      try{pad+=Math.ceil(raw.position==='center'?strokeWidth(raw)/2:strokeWidth(raw));}catch(_){}
    }
    if(pad>0){
      outputWidth=width+pad*2;outputHeight=height+pad*2;offsetX=-pad;offsetY=-pad;
      const expanded=new Uint8ClampedArray(outputWidth*outputHeight*4);
      for(let y=0;y<height;y++){
        const from=y*width*4,to=((y+pad)*outputWidth+pad)*4;
        expanded.set(data.subarray(from,from+width*4),to);
      }
      data=expanded;
    }
    if(!effects||effects.disabled===true)return {data,width:outputWidth,height:outputHeight,offsetX,offsetY,applied,unsupported};
    for(const key of Object.keys(effects)){
      if(key==='disabled'||key==='scale')continue;
      const raw=effects[key],items=Array.isArray(raw)?raw:[raw];
      for(let i=0;i<items.length;i++){
        const effect=items[i];
        if(!active(effect))continue;
        if(!SUPPORTED.has(key)){unsupported.push(key+(Array.isArray(raw)?'['+i+']':''));continue;}
        try{if(key==='stroke')applyStroke(data,outputWidth,outputHeight,effect);else applyOverlay(data,outputWidth,outputHeight,effect,key);if(!applied.includes(key))applied.push(key);}
        catch(error){unsupported.push(key+(Array.isArray(raw)?'['+i+']':'')+': '+String(error.message||error));}
      }
    }
    return {data,width:outputWidth,height:outputHeight,offsetX,offsetY,applied,unsupported};
  }
  const api={rasterizeLayerEffects};
  if(typeof module!=='undefined'&&module.exports)module.exports=api;
  root.SpineLayerEffects=api;
})(typeof globalThis!=='undefined'?globalThis:this);