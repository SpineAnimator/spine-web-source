(function(root){
  'use strict';
  const SUPPORTED=new Set(['gradientOverlay','solidFill','innerShadow','bevel']);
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
  function px(v,scale=1){if(Number.isFinite(v))return Math.max(0,v*scale);if(!v||!Number.isFinite(v.value))return 0;const u=String(v.units||'Pixels').toLowerCase();if(['pixel','pixels','px','none'].includes(u))return Math.max(0,v.value);if(['point','points'].includes(u))return Math.max(0,v.value*96/72);throw Error('unsupported effect measurement unit='+u);}
  function blur(a,w,h,r){
    if(r<=0)return new Float32Array(a);const n=Math.max(1,Math.ceil(r)),t=new Float32Array(a.length),o=new Float32Array(a.length);
    for(let y=0;y<h;y++)for(let x=0;x<w;x++){let s=0,c=0;for(let k=-n;k<=n;k++){let xx=x+k;if(xx>=0&&xx<w){s+=a[y*w+xx];c++;}}t[y*w+x]=s/c;}
    for(let y=0;y<h;y++)for(let x=0;x<w;x++){let s=0,c=0;for(let k=-n;k<=n;k++){let yy=y+k;if(yy>=0&&yy<h){s+=t[yy*w+x];c++;}}o[y*w+x]=s/c;}return o;
  }
  function blend(base,color,mode){const b=base/255,c=color/255;if(mode==='multiply')return b*c*255;if(mode==='screen')return(1-(1-b)*(1-c))*255;if(mode==='normal'||!mode)return color;throw Error('unsupported blend mode='+mode);}
  function paint(data,p,color,a,mode){a=clamp(a);for(let c=0;c<3;c++){const k=['r','g','b'][c],v=blend(data[p+c],color[k],mode);data[p+c]=Math.round(data[p+c]*(1-a)+v*a);}}
  function contourValue(contour,value){
    if(!contour||!Array.isArray(contour.curve)||contour.curve.length<2)return clamp(value);
    if(contour.curve.some(p=>p.curved===true))throw Error('curved Photoshop effect contours are unsupported');
    const points=contour.curve.slice().sort((a,b)=>a.x-b.x),x=clamp(value)*255;
    if(x<=points[0].x)return clamp(points[0].y/255);
    if(x>=points[points.length-1].x)return clamp(points[points.length-1].y/255);
    for(let i=0;i<points.length-1;i++){const a=points[i],b=points[i+1];if(x>=a.x&&x<=b.x){const t=(x-a.x)/Math.max(1,b.x-a.x);return clamp((a.y+(b.y-a.y)*t)/255);}}
    return clamp(value);
  }
  function innerShadow(data,w,h,effects,scale,globalAngle){
    for(const e of effects){const size=px(e.size,scale),d=px(e.distance,scale),choke=px(e.choke,scale);
      const angle=(e.useGlobalLight&&Number.isFinite(globalAngle)?globalAngle:finite(e.angle,120))*Math.PI/180,dx=Math.cos(angle)*d,dy=-Math.sin(angle)*d;
      const a=new Float32Array(w*h);for(let i=0;i<a.length;i++)a[i]=data[i*4+3]/255;
      const shifted=new Float32Array(a.length);
      for(let y=0;y<h;y++)for(let x=0;x<w;x++){const sx=x-dx,sy=y-dy,x0=Math.floor(sx),y0=Math.floor(sy),fx=sx-x0,fy=sy-y0,at=(xx,yy)=>xx<0||yy<0||xx>=w||yy>=h?0:a[yy*w+xx];
        shifted[y*w+x]=at(x0,y0)*(1-fx)*(1-fy)+at(x0+1,y0)*fx*(1-fy)+at(x0,y0+1)*(1-fx)*fy+at(x0+1,y0+1)*fx*fy;}
      const blurred=blur(shifted,w,h,Math.max(.5,size*.5)),color=e.color||{r:0,g:0,b:0},op=clamp(finite(e.opacity,1)),mode=e.blendMode||'multiply';
      for(let i=0;i<a.length;i++)if(a[i]>0)paint(data,i*4,color,contourValue(e.contour,clamp((1-blurred[i]+choke/Math.max(1,size+choke))*a[i]))*op,mode);
    }
  }
  function bevel(data,w,h,e,scale,globalAngle){
    const size=px(e.size,scale);if(size<=0)throw Error('bevel size must be positive');
    if(e.useTexture===true||e.useShape===true)throw Error('bevel texture/shape contours are unsupported');
    if(e.technique&&e.technique!=='smooth')throw Error('bevel technique '+e.technique+' is unsupported');
    if(e.style&&!['inner bevel','outer bevel'].includes(e.style))throw Error('bevel style '+e.style+' is unsupported');
    const a=new Float32Array(w*h),d=new Float32Array(w*h);for(let i=0;i<a.length;i++){a[i]=data[i*4+3]/255;d[i]=a[i]>0?1e6:0;}
    for(let y=0;y<h;y++)for(let x=0;x<w;x++){const i=y*w+x;if(a[i]>0&&(x===0||y===0||x===w-1||y===h-1||a[i-1]===0||a[i+1]===0||a[i-w]===0||a[i+w]===0))d[i]=.5;}
    const diag=Math.SQRT2;for(let pass=0;pass<2;pass++){const ys=pass===0?0:h-1,ye=pass===0?h:-1,ysd=pass===0?1:-1,xs=pass===0?0:w-1,xe=pass===0?w:-1,xsd=pass===0?1:-1;
      for(let y=ys;y!==ye;y+=ysd)for(let x=xs;x!==xe;x+=xsd){const i=y*w+x;if(a[i]<=0)continue;const ns=pass===0?[[-1,0,1],[0,-1,1],[-1,-1,diag],[1,-1,diag]]:[[1,0,1],[0,1,1],[1,1,diag],[-1,1,diag]];
        for(const [ox,oy,c] of ns){const xx=x+ox,yy=y+oy;if(xx>=0&&yy>=0&&xx<w&&yy<h)d[i]=Math.min(d[i],d[yy*w+xx]+c);}}}
    const angle=(e.useGlobalLight&&Number.isFinite(globalAngle)?globalAngle:finite(e.angle,120))*Math.PI/180,alt=finite(e.altitude,30)*Math.PI/180;
    const lx=Math.cos(angle)*Math.cos(alt),ly=-Math.sin(angle)*Math.cos(alt),lz=Math.sin(alt),hi=e.highlightColor||{r:255,g:255,b:255},sh=e.shadowColor||{r:0,g:0,b:0};
    const dir=e.direction==='down'?-1:1,hOp=clamp(finite(e.highlightOpacity,.75))*clamp(finite(e.strength,100)/100),sOp=clamp(finite(e.shadowOpacity,.75))*clamp(finite(e.strength,100)/100);
    const softened=px(e.soften,scale),dist=softened?blur(d,w,h,softened):d;
    for(let y=0;y<h;y++)for(let x=0;x<w;x++){const i=y*w+x;if(a[i]<=0||dist[i]>size+softened)continue;
      const nx0=dist[y*w+Math.max(0,x-1)]-dist[y*w+Math.min(w-1,x+1)],ny0=dist[Math.max(0,y-1)*w+x]-dist[Math.min(h-1,y+1)*w+x],len=Math.hypot(nx0,ny0,1)||1;
      let light=(nx0*lx+ny0*ly+lz)/len*dir;if(e.style==='outer bevel')light=-light;
      const v=Math.abs(light)*contourValue(e.contour,clamp(1-dist[i]/Math.max(1,size+softened))),p=i*4;
      if(light>=0)paint(data,p,hi,v*hOp,e.highlightBlendMode||'screen');else paint(data,p,sh,v*sOp,e.shadowBlendMode||'multiply');
    }
  }
  function flatten(path){
    if(!path||path.open!==false||!Array.isArray(path.knots)||path.knots.length<3)throw Error('invalid or unsupported path geometry');
    const out=[],ks=path.knots,anchor=k=>({x:k.points[2],y:k.points[3]});
    for(let i=0;i<ks.length;i++){const a=ks[i],b=ks[(i+1)%ks.length];if(!Array.isArray(a.points)||a.points.length!==6||!Array.isArray(b.points)||b.points.length!==6)throw Error('invalid or unsupported path geometry');
      const p0=anchor(a),p1={x:a.points[4],y:a.points[5]},p2={x:b.points[0],y:b.points[1]},p3=anchor(b),curv=(p0.x-p1.x)**2+(p0.y-p1.y)**2+(p2.x-p3.x)**2+(p2.y-p3.y)**2,steps=Math.max(2,Math.min(32,Math.ceil(Math.sqrt(curv)/2)));
      for(let j=0;j<steps;j++){const t=j/steps,u=1-t;out.push({x:u*u*u*p0.x+3*u*u*t*p1.x+3*u*t*t*p2.x+t*t*t*p3.x,y:u*u*u*p0.y+3*u*u*t*p1.y+3*u*t*t*p2.y+t*t*t*p3.y});}}
    return out;
  }
  function insidePath(x,y,pts,rule){let winding=0,inside=false;for(let i=0,j=pts.length-1;i<pts.length;j=i++){const a=pts[j],b=pts[i];if((a.y>y)!==(b.y>y)){const cross=(b.x-a.x)*(y-a.y)/(b.y-a.y)+a.x;if(x<cross)inside=!inside;}if(a.y<=y){if(b.y>y&&(b.x-a.x)*(y-a.y)-(x-a.x)*(b.y-a.y)>0)winding++;}else if(b.y<=y&&(b.x-a.x)*(y-a.y)-(x-a.x)*(b.y-a.y)<0)winding--;}return rule==='non-zero'?winding!==0:inside;}
  function vectorMask(data,w,h,mask,input){
    if(!mask||mask.disable===true)return false;if(!Array.isArray(mask.paths)||!mask.paths.length)throw Error('invalid or unsupported path geometry');
    const feather=finite(input.vectorMaskFeather,finite(mask.vectorMaskFeather,0));if(feather>0)throw Error('vector-mask feather is unsupported');
    const polys=mask.paths.map(flatten),off=input.vectorMaskOffset||{x:0,y:0},density=clamp(finite(input.vectorMaskDensity,finite(mask.vectorMaskDensity,1)));
    for(let y=0;y<h;y++)for(let x=0;x<w;x++){let hit=mask.fillStartsWithAllPixels===true;
      for(let p=0;p<mask.paths.length;p++){const path=mask.paths[p],yes=insidePath(x+.5-(off.x||0),y+.5-(off.y||0),polys[p],path.fillRule),op=path.operation||'combine';
        if(op==='subtract')hit=hit&&!yes;else if(op==='intersect')hit=hit&&yes;else if(op==='exclude')hit=hit!==yes;else if(op==='combine')hit=hit||yes;else throw Error('unsupported vector-mask path operation='+op);}
      if(mask.invert===true)hit=!hit;const i=(y*w+x)*4;data[i+3]=Math.round(data[i+3]*(1-density+density*(hit?1:0)));
    }return true;
  }
  function rasterizeLayerEffects(input){
    const {width,height,effects}=input||{};
    if(!Number.isInteger(width)||!Number.isInteger(height)||width<1||height<1||!input.data||input.data.length!==width*height*4)
      throw new TypeError('Layer pixel buffer dimensions are invalid');
    const data=new Uint8ClampedArray(input.data),applied=[],unsupported=[],shadows=[],bevels=[];
    if(effects&&effects.disabled!==true){
      for(const key of Object.keys(effects)){
        if(key==='disabled'||key==='scale')continue;
        const raw=effects[key],items=Array.isArray(raw)?raw:[raw];
        for(let i=0;i<items.length;i++){const e=items[i];if(!active(e))continue;
          if(!SUPPORTED.has(key)){unsupported.push(key+(Array.isArray(raw)?'['+i+']':''));continue;}
          if(key==='innerShadow'){shadows.push(e);continue;}if(key==='bevel'){bevels.push(e);continue;}
          try{applyOverlay(data,width,height,e,key);if(!applied.includes(key))applied.push(key);}
          catch(error){unsupported.push(key+(Array.isArray(raw)?'['+i+']':'')+': '+String(error.message||error));}
        }
      }
      const scale=finite(effects.scale,finite(input.resolutionScale,1));
      if(!(scale>0)){if(shadows.length)unsupported.push('innerShadow: resolution scale must be positive');if(bevels.length)unsupported.push('bevel: resolution scale must be positive');}
      else{
        if(shadows.length)try{innerShadow(data,width,height,shadows,scale,input.globalAngle);applied.push('innerShadow');}catch(e){unsupported.push('innerShadow: '+String(e.message||e));}
        for(const e of bevels)try{bevel(data,width,height,e,scale,input.globalAngle);if(!applied.includes('bevel'))applied.push('bevel');}catch(error){unsupported.push('bevel: '+String(error.message||error));}
      }
    }
    if(input.vectorMask&&input.vectorMask.disable!==true)try{if(vectorMask(data,width,height,input.vectorMask,input))applied.push('vectorMask');}catch(error){unsupported.push('vectorMask: '+String(error.message||error));}
    return {data,width,height,offset:{x:0,y:0},applied,unsupported};
  }
  const api={rasterizeLayerEffects};
  if(typeof module!=='undefined'&&module.exports)module.exports=api;
  root.SpineLayerEffects=api;
})(typeof globalThis!=='undefined'?globalThis:this);
