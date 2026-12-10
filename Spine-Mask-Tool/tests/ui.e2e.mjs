import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile, mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { resolve, extname, sep } from 'node:path';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { deflateSync } from 'node:zlib';

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE);
const root = resolve(process.cwd());
const mime = { '.html':'text/html', '.js':'text/javascript', '.css':'text/css', '.json':'application/json', '.png':'image/png' };
const server = createServer(async (req,res) => {
  try {
    const pathname = decodeURIComponent(new URL(req.url, 'http://127.0.0.1').pathname);
    let file = resolve(root, '.' + pathname);
    if (pathname.endsWith('/')) file = resolve(file, 'index.html');
    if (file !== root && !file.startsWith(root + sep)) { res.writeHead(403).end(); return; }
    const data = await readFile(file);
    res.writeHead(200, { 'content-type': mime[extname(file)] || 'application/octet-stream' });
    res.end(data);
  } catch { res.writeHead(404).end('Not found'); }
});
await new Promise(resolve => server.listen(4173, '127.0.0.1', resolve));

function crc32(buffer) {
  let crc = 0xffffffff;
  for (const byte of buffer) {
    crc ^= byte;
    for (let bit=0; bit<8; bit++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
  }
  return (crc ^ 0xffffffff) >>> 0;
}
function png(width=48,height=48) {
  const raw = Buffer.alloc(height * (1 + width * 4));
  for (let y=0; y<height; y++) {
    const row = y * (1 + width * 4);
    raw[row] = 0;
    for (let x=0; x<width; x++) {
      const p = row + 1 + x * 4;
      if (x >= 8 && x < width-8 && y >= 8 && y < height-8) {
        raw[p] = 240; raw[p+1] = 180; raw[p+2] = 90; raw[p+3] = 255;
      }
    }
  }
  function chunk(type,data) {
    const name = Buffer.from(type), out = Buffer.alloc(12 + data.length);
    out.writeUInt32BE(data.length,0); name.copy(out,4); data.copy(out,8);
    out.writeUInt32BE(crc32(Buffer.concat([name,data])),8+data.length);
    return out;
  }
  const ihdr=Buffer.alloc(13);
  ihdr.writeUInt32BE(width,0); ihdr.writeUInt32BE(height,4);
  ihdr[8]=8; ihdr[9]=6;
  return Buffer.concat([
    Buffer.from([137,80,78,71,13,10,26,10]),
    chunk('IHDR',ihdr), chunk('IDAT',deflateSync(raw)), chunk('IEND',Buffer.alloc(0))
  ]);
}

function zipStore(entries) {
  const locals=[],centrals=[];let offset=0;
  const join=items=>Buffer.concat(items.map(x=>Buffer.from(x)));
  for(const [name,value] of entries){
    const filename=Buffer.from(name),data=Buffer.from(value),crc=crc32(data);
    const local=Buffer.alloc(30),lv=new DataView(local.buffer,local.byteOffset,local.byteLength);
    lv.setUint32(0,0x04034b50,true);lv.setUint16(4,20,true);lv.setUint16(6,0x800,true);
    lv.setUint32(14,crc,true);lv.setUint32(18,data.length,true);lv.setUint32(22,data.length,true);
    lv.setUint16(26,filename.length,true);
    locals.push(local,filename,data);
    const central=Buffer.alloc(46),cv=new DataView(central.buffer,central.byteOffset,central.byteLength);
    cv.setUint32(0,0x02014b50,true);cv.setUint16(4,20,true);cv.setUint16(6,20,true);
    cv.setUint16(8,0x800,true);cv.setUint32(16,crc,true);cv.setUint32(20,data.length,true);
    cv.setUint32(24,data.length,true);cv.setUint16(28,filename.length,true);cv.setUint32(42,offset,true);
    centrals.push(central,filename);offset+=local.length+filename.length+data.length;
  }
  const directory=join(centrals),end=Buffer.alloc(22),ev=new DataView(end.buffer,end.byteOffset,end.byteLength);
  ev.setUint32(0,0x06054b50,true);ev.setUint16(8,entries.length,true);ev.setUint16(10,entries.length,true);
  ev.setUint32(12,directory.length,true);ev.setUint32(16,offset,true);
  return join([...locals,directory,end]);
}

function skeleton(names) {
  return {
    skeleton:{spine:'4.3.26',images:'./images/'},
    bones:[{name:'root'}],
    slots:names.map(name=>({name,bone:'root',attachment:name})),
    skins:[{name:'default',attachments:Object.fromEntries(names.map(name=>[name,{
      [name]:{type:'region',path:name,width:48,height:48,x:0,y:0}
    }]))}],
    animations:{idle:{bones:{root:{translate:[{time:0,x:0,y:0},{time:1,x:0,y:0}]}}}}
  };
}
async function importFixture(page,names) {
  const files=[
    {name:'fixture.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(skeleton(names)))},
    ...names.map(name=>({name:name+'.png',mimeType:'image/png',buffer:png()}))
  ];
  await page.locator('#project-files').setInputFiles(files);
  await page.waitForFunction(n => document.querySelectorAll('#selection-tree input[type="checkbox"]').length === 1 + 2*n,
    names.length);
}
async function verifyZip(download,outDir) {
  const path=resolve(outDir,download.suggestedFilename());
  await download.saveAs(path);
  const entries=execFileSync('unzip',['-Z1',path],{encoding:'utf8'}).trim().split(/\r?\n/);
  const jsonName=entries.find(name=>name.endsWith('-mask.json'));
  assert.ok(jsonName,'export ZIP must contain the masked Spine JSON');
  assert.ok(entries.includes('images/body.png') || entries.includes('images/eyes.png'),
    'export ZIP must preserve the source region texture');
  const exported=JSON.parse(execFileSync('unzip',['-p',path,jsonName],{encoding:'utf8'}));
  const clipSlot=exported.slots.find(slot=>slot.attachment==='clip');
  assert.ok(clipSlot,'exported skeleton must contain a clipping slot');
  const skin=exported.skins.find(item=>item.name==='default');
  assert.ok(skin?.attachments?.[clipSlot.name]?.clip,'exported skin must contain the clipping attachment');
  assert.equal(skin.attachments[clipSlot.name].clip.type,'clipping');
  assert.ok(exported.animations?.idle,'original animation must survive export');
  return {path,entries,exported};
}
async function makeZip(page,outDir) {
  const downloadPromise = page.waitForEvent('download',{timeout:30000}).catch(async error => {
    const status = await page.locator('#status').textContent();
    const button = await page.locator('#do-all').textContent();
    const agent = await page.evaluate(() => window.SpineMaskAgentControl.getStatus());
    throw new Error('Make Mask produced no download: '+String(status)+'; button='+String(button)+'; agent='+JSON.stringify(agent)+'; '+error.message);
  });
  const [download] = await Promise.all([downloadPromise,page.locator('#do-all').click()]);
  return verifyZip(download,outDir);
}

const browser=await chromium.launch({headless:true,args:['--no-sandbox','--disable-dev-shm-usage']});
try {
  const page=await browser.newPage({acceptDownloads:true});
  const errors=[];
  page.on('pageerror',error=>errors.push(String(error)));
  await page.goto('http://127.0.0.1:4173/Spine-Mask-Tool/',{waitUntil:'domcontentloaded'});
  await page.locator('#do-all').waitFor({state:'visible'});

  // The quick workflow must not remove the advanced Agents interface or its
  // stable automation contract. Exercise both mode transitions in Chromium.
  const agentApiReady=await page.evaluate(()=>{
    const api=window.SpineMaskAgentControl;
    return !!api && [
      'getHighlightEdges','setHighlightEdges','loadFiles','getSelectableObjects',
      'setSelectedObjects','runFullWorkflow','generate','verifyLinuxCI',
      'getLinuxStatus','getStatus'
    ].every(name=>typeof api[name]==='function');
  });
  assert.equal(agentApiReady,true,'SpineMaskAgentControl public API must remain available');
  const modeToggle=page.locator('#agent-toggle');
  assert.equal(await modeToggle.textContent(),'Agents');
  assert.equal(await modeToggle.getAttribute('aria-expanded'),'false');
  assert.equal(await page.locator('#agent-controls').isVisible(),false);
  await modeToggle.click();
  assert.equal(await modeToggle.textContent(),'Simple');
  assert.equal(await modeToggle.getAttribute('aria-expanded'),'true');
  assert.equal(await page.locator('#agent-controls').isVisible(),true,
    'Agents mode must expose the full advanced controls');
  for(const selector of ['#bridge-refresh','#bridge-choose','#native-preview','#linux-verify']){
    assert.equal(await page.locator(selector).isVisible(),true,
      'Agents mode must preserve '+selector);
  }
  assert.equal(await page.locator('#bridge-install,#quick-install-bridge').count(),0,
    'End users must not need to install a Bridge manually.');
  assert.equal(await page.locator('#quick-from-spine').isVisible(),false,
    'quick controls must not overlap the advanced Agents interface');
  await modeToggle.click();
  assert.equal(await modeToggle.textContent(),'Agents');
  assert.equal(await page.locator('#agent-controls').isVisible(),false);
  assert.equal(await page.locator('#quick-from-spine').isVisible(),true);

  await page.evaluate(() => window.SpineMaskAgentControl.setHighlightEdges(false));

  // One unambiguous attachment is preselected, and the real Make Mask action
  // must produce a valid ZIP preserving the Spine animation and texture.
  await importFixture(page,['body']);
  assert.equal(await page.locator('#selection-tree input[type="checkbox"]:checked').count(),3,
    'single attachment, its slot, and its bone must be checked');
  assert.match(await page.locator('#do-all').textContent(),/Make Mask · 1/);
  const outDir=await mkdtemp(resolve(tmpdir(),'spine-mask-e2e-'));
  const single=await makeZip(page,outDir);
  assert.equal(single.exported.skeleton.spine,'4.3.26');

  // Two possible attachments must never be guessed. Explicitly selecting one
  // attachment must then allow the same Make Mask -> ZIP workflow.
  await page.reload({waitUntil:'domcontentloaded'});
  await page.evaluate(() => window.SpineMaskAgentControl.setHighlightEdges(false));
  await importFixture(page,['body','eyes']);
  assert.equal(await page.locator('#selection-tree input[type="checkbox"]:checked').count(),0,
    'ambiguous multi-attachment project must start with no selection');
  assert.equal(await page.locator('#do-all').textContent(),'Make Mask');
  await page.locator('#selection-tree input[type="checkbox"]').nth(2).check();
  assert.equal(await page.locator('#selection-tree input[type="checkbox"]:checked').count(),2,
    'explicit attachment and its slot must be checked');
  assert.equal(await page.locator('#selection-tree input[type="checkbox"]').nth(0).evaluate(el=>el.indeterminate),true,
    'parent bone must show a partial selection when only one of its two attachments is selected');
  const multi=await makeZip(page,outDir);
  assert.equal(multi.exported.skeleton.spine,'4.3.26');

  // The one-button path starts with no imported project, prefers the local
  // Bridge, then opens the project picker and automatically exports after
  // selection when Native Messaging is unavailable in the browser runner.
  await page.reload({waitUntil:'domcontentloaded'});
  await page.locator('#do-all').waitFor({state:'visible'});
  await page.locator('#do-all').click();
  const chooseFiles=page.locator('#quick-choose-project');
  await chooseFiles.waitFor({state:'visible',timeout:15000});
  assert.equal(await chooseFiles.textContent(),'Choose project files',
    'unavailable Bridge must expose an explicit user-gesture file-picker fallback');
  const chooserPromise=page.waitForEvent('filechooser',{timeout:10000});
  const fallbackDownloadPromise=page.waitForEvent('download',{timeout:45000});
  await chooseFiles.click();
  const chooser=await chooserPromise;
  assert.equal(chooser.isMultiple(),true,'one-button fallback must accept a full Spine project bundle');
  await chooser.setFiles([
    {name:'fixture.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(skeleton(['body'])))},
    {name:'body.png',mimeType:'image/png',buffer:png()}
  ]);
  const fallbackDownload=await fallbackDownloadPromise;
  const fallback=await verifyZip(fallbackDownload,outDir);
  assert.equal(fallback.exported.skeleton.spine,'4.3.26');
  assert.equal(fallback.exported.slots.find(slot=>slot.attachment==='clip').attachment,'clip');

  // A saved binary .spine project plus its relative texture folder must import
  // through the licensed server without Chrome Native Messaging or Bridge.
  await page.route('https://spine-mask-native-gateway.vladyslavchaplygin.workers.dev/v2/**',async route=>{
    const request=route.request(),url=new URL(request.url()),method=request.method();
    const cors={
      'access-control-allow-origin':'http://127.0.0.1:4173',
      'access-control-allow-methods':'GET,POST,PUT,DELETE,OPTIONS',
      'access-control-allow-headers':'authorization,content-type,x-chunk-sha256',
      'access-control-max-age':'600'
    };
    if(method==='OPTIONS'){await route.fulfill({status:204,headers:cors,body:''});return;}
    const json=(status,data)=>route.fulfill({status,headers:{...cors,'content-type':'application/json'},body:JSON.stringify(data)});
    if(url.pathname==='/v2/sessions'&&method==='POST'){
      assert.equal(JSON.parse(request.postData()||'{}').mode,'native-roundtrip');
      await json(201,{id:'89b67ac5-3d5b-4887-99ae-838ecc7c7e80',uploadToken:'source-write',resultToken:'source-read',
        partBytes:4194304,maxParts:16,maxBytes:67108864});return;
    }
    if(url.pathname.endsWith('/input/0')&&method==='PUT'){
      const body=request.postDataBuffer();
      assert.ok(body?.length>0);
      assert.equal(request.headers()['x-chunk-sha256'],createHash('sha256').update(body).digest('hex'));
      page.__spineSourceHash=createHash('sha256').update(body).digest('hex');
      await json(202,{part:0,bytes:body.length});return;
    }
    if(url.pathname.endsWith('/commit')&&method==='POST'){
      assert.ok(page.__spineSourceHash);
      await json(202,{status:'queued'});return;
    }
    if(url.pathname.endsWith('/status')&&method==='GET'){
      const inputSha=page.__spineSourceHash;
      const outputSha=createHash('sha256').update(nativeImportZip).digest('hex');
      await json(200,{status:'ready',parts:1,size:nativeImportZip.length,sha256:outputSha,inputSha256:inputSha,
        receipt:{mode:'native-roundtrip',spineVersion:'4.3.26',sourceSha256:inputSha,inputSha256:inputSha,
          resultSha256:outputSha,nativeImportVerified:true,nativeExportVerified:true,animationsPreserved:true,
          clippingAttachments:0,originalAssetsRetained:1,vertices:0}});return;
    }
    if(url.pathname.endsWith('/result/0')&&method==='GET'){
      await route.fulfill({status:200,headers:{...cors,'content-type':'application/octet-stream'},body:nativeImportZip});return;
    }
    if(url.pathname.endsWith('/89b67ac5-3d5b-4887-99ae-838ecc7c7e80')&&method==='DELETE'){
      await json(200,{status:'deleted'});return;
    }
    await json(404,{error:'unexpected_test_route'});
  });
  const convertedScene={
    skeleton:{spine:'4.3.26',images:'./images/',width:48,height:48},
    bones:[{name:'root'}],
    slots:[{name:'button',bone:'root',attachment:'fr'}],
    skins:[{name:'default',attachments:{button:{fr:{type:'region',path:'editable/btn_again/fr',width:48,height:48}}}}],
    animations:{idle:{}}
  };
  const nativeImportZip=zipStore([
    ['project.spine',Buffer.from('NATIVE_SPINE_PROJECT_BINARY_4_3_26')],
    ['export/scene.json',Buffer.from(JSON.stringify(convertedScene))],
    ['images/editable/btn_again/fr.png',png()]
  ]);
  await page.reload({waitUntil:'domcontentloaded'});
  const imported=await page.evaluate(async textureBytes=>{
    const project=new File([new Uint8Array(64).fill(7)],'totalwin.spine',{type:'application/octet-stream'});
    Object.defineProperty(project,'webkitRelativePath',{value:'total win/totalwin.spine'});
    const texture=new File([new Uint8Array(textureBytes)],'fr.png',{type:'image/png'});
    Object.defineProperty(texture,'webkitRelativePath',{value:'total win/editable/btn_again/fr.png'});
    return window.SpineMaskAgentControl.loadFiles([project,texture]);
  },[...png()]);
  assert.equal(imported.status,'loaded');
  assert.equal(imported.mode,'spine-native');
  const importedObjects=await page.evaluate(()=>window.SpineMaskAgentControl.getSelectableObjects());
  assert.equal(importedObjects.length,1);
  assert.equal(importedObjects[0].path,'editable/btn_again/fr');
  assert.match(await page.locator('#status').textContent(),/no Bridge required/i);
  assert.equal(await page.locator('#bridge-setup').evaluate(el=>el.open),false);
  await page.unroute('https://spine-mask-native-gateway.vladyslavchaplygin.workers.dev/v2/**');

  assert.ok(!errors.length,'browser runtime errors: '+errors.join('; '));
  console.log('SPINE_MASK_TOOL_CHROMIUM_E2E_PASS',JSON.stringify({
    single:{selected:1,zipEntries:single.entries.length},
    multiple:{selected:1,zipEntries:multi.entries.length},
    oneButtonFallback:{selected:1,zipEntries:fallback.entries.length},
    browserErrors:errors.length
  }));
} finally {
  await browser.close();
  await new Promise(resolve=>server.close(resolve));
}
