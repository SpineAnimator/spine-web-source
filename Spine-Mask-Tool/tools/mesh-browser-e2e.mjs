import assert from "node:assert/strict";
import path from "node:path";
import {createRequire} from "node:module";
import {execFileSync} from "node:child_process";
const require=createRequire(import.meta.url);
const {chromium}=require(path.join(process.env.RUNNER_TEMP,"mask-ui/node_modules/playwright"));
const browser=await chromium.launch({headless:true,args:["--no-sandbox","--disable-dev-shm-usage"]});
const url=process.env.SPINE_MASK_TEST_URL||"http://127.0.0.1:8765/Spine-Mask-Tool/";
const makeTexture=async page=>Buffer.from(await page.evaluate(()=>{
 const c=document.createElement("canvas");c.width=64;c.height=64;
 const g=c.getContext("2d");g.fillStyle="#ffb320";g.fillRect(7,7,50,50);
 return c.toDataURL("image/png").split(",")[1];
}),"base64");
async function runCase(weighted){
 const page=await browser.newPage({acceptDownloads:true});
 const errors=[];page.on("pageerror",error=>errors.push(error.message));
 await page.addInitScript(()=>{
  const original=window.fetch.bind(window);
  window.fetch=(input,...args)=>String(input).includes("workers.dev")||String(input).includes("/v2/")
   ?Promise.reject(new Error("Mesh UI test blocks external uploads")):original(input,...args);
 });
 try{
  const response=await page.goto(url,{waitUntil:"load",timeout:60000});
  assert.equal(response.status(),200);
  await page.waitForFunction(()=>!!window.SpineMaskAgentControl,{timeout:45000});
  const texture=await makeTexture(page);
  const bones=weighted
   ?[{name:"root"},{name:"left",parent:"root",x:-24},{name:"right",parent:"root",x:24}]
   :[{name:"root"}];
  const mesh=weighted?{
   type:"mesh",path:"mesh-tex",uvs:[0,0,1,0,1,1,0,1],triangles:[0,1,2,2,3,0],
   bones:[1,1,1,2,1,2,1,1],
   vertices:[0,-24,1,0,-24,1,0,24,1,0,24,1]
  }:{
   type:"mesh",path:"mesh-tex",uvs:[0,0,1,0,1,1,0,1],triangles:[0,1,2,2,3,0],
   vertices:[-24,-24,24,-24,24,24,-24,24]
  };
  const scene={skeleton:{spine:"4.3.26",width:64,height:64,images:"./images/"},
   bones,slots:[{name:"mesh-slot",bone:"root",attachment:"meshPart"}],
   skins:[{name:"default",attachments:{"mesh-slot":{meshPart:mesh}}}]};
  await page.locator("#project-files").setInputFiles([
   {name:"mesh-scene.json",mimeType:"application/json",buffer:Buffer.from(JSON.stringify(scene))},
   {name:"mesh-tex.png",mimeType:"image/png",buffer:texture}
  ]);
  await page.waitForFunction(()=>document.querySelectorAll("#selection-tree .tree-row").length>=3,{timeout:20000});
  const row=page.locator("#selection-tree label.tree-row").filter({hasText:"meshPart"});
  assert.equal(await row.count(),1,"Mesh attachment must appear in the selection tree");
  assert.match(await row.textContent(),/meshPart/);
  await row.locator("input").check();
  assert.match(await page.locator("#do-all").textContent(),/Make Mask · 1/);
  const downloadWait=page.waitForEvent("download",{timeout:60000});
  await page.locator("#do-all").click();
  const download=await downloadWait;
  const zipPath=path.join(process.env.RUNNER_TEMP,weighted?"weighted-mesh-mask.zip":"unweighted-mesh-mask.zip");
  await download.saveAs(zipPath);
  const py=`import sys,zipfile,json
z=zipfile.ZipFile(sys.argv[1]); names=z.namelist()
assert any(x.endswith("mesh-tex.png") for x in names), "mesh texture lost"
p=next(x for x in names if x.endswith("-mask.json")); j=json.loads(z.read(p))
mesh=j["skins"][0]["attachments"]["mesh-slot"]["meshPart"]
assert mesh["type"]=="mesh" and len(mesh["uvs"])==8 and mesh["triangles"]==[0,1,2,2,3,0], "source Mesh geometry changed"
clip=j["skins"][0]["attachments"]["auto_mask_multi"]["clip"]
assert clip["type"]=="clipping" and clip["vertexCount"]>=3, "clip attachment missing"
weighted=sys.argv[2]=="weighted"
if weighted:
 cursor=0
 for _ in range(clip["vertexCount"]):
  count=clip["vertices"][cursor]; cursor+=1
  assert 1<=count<=4, "invalid weighted clipping influence count"
  total=0
  for _ in range(count):
   bone=clip["vertices"][cursor]; x=clip["vertices"][cursor+1]; y=clip["vertices"][cursor+2]; weight=clip["vertices"][cursor+3]
   cursor+=4
   assert bone in (1,2) and all(isinstance(v,(int,float)) for v in (x,y,weight)) and weight>0, "invalid weighted clipping influence"
   total+=weight
  assert abs(total-1)<0.001, "weighted clipping influences must sum to one"
 assert cursor==len(clip["vertices"]), "weighted clipping stream has trailing values"
print("SPINE_MASK_MESH_BROWSER_EXPORT_PASS",sys.argv[2],clip["vertexCount"])`;
  execFileSync("python3",["-c",py,zipPath,weighted?"weighted":"unweighted"],{stdio:"inherit"});
  assert.deepEqual(errors,[]);
 }finally{await page.close();}
}
try{
 await runCase(false);
 await runCase(true);
 console.log("SPINE_MASK_MESH_TRIANGLE_AND_WEIGHTED_BROWSER_E2E_PASS");
}finally{await browser.close();}
