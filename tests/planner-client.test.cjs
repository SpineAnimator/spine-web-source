const test=require('node:test');
const assert=require('node:assert/strict');
const client=require('../planner-client.js');

const BASE='https://spine-plan-api.spine-animator-f8692224.workers.dev';
const JOB_ID='00000000-0000-4000-8000-000000000001';
const REQUEST_ID='00000000-0000-4000-8000-000000000002';
const plan={scene:{nodes:[{id:'fruit',asset:'cherry'}],drawOrder:['fruit'],clips:[{id:'move',duration:1,tracks:[]}]},
  validation:{initialPosePreserved:true,drawOrderPreserved:true,sourceLayers:1}};

function response(body,status=200){
  return{response:{status},bytes:new TextEncoder().encode(JSON.stringify(body)).buffer};
}

test('planner submits one idempotent async job and polls until its plan is complete',async()=>{
  const calls=[];let statusReads=0;
  const result=await client.fetchPlannerWithRetry('{"image":"data:image/png;base64,AA==","layers":[]}',{
    baseUrl:BASE,requestId:REQUEST_ID,pollIntervalMs:0,sleep:async()=>{},
    fetchLimited:async(url,init,limit,stage,timeout)=>{
      calls.push({url,init,limit,stage,timeout});
      if(url===BASE+'/api/plan-async'){
        assert.equal(init.method,'POST');
        assert.equal(init.headers['X-Request-ID'],REQUEST_ID);
        assert.equal(init.headers['content-type'],'application/json');
        assert.equal(timeout,15000);
        return response({jobId:JOB_ID,status:'queued'},202);
      }
      assert.equal(url,BASE+'/api/plan-status?id='+JOB_ID);
      assert.equal(init.method,'GET');
      statusReads++;
      return statusReads===1?response({status:'running'}):response({status:'complete',plan});
    }
  });
  assert.equal(calls.filter(x=>x.init.method==='POST').length,1);
  assert.equal(statusReads,2);
  assert.equal(result.jobId,JOB_ID);
  assert.equal(result.requestId,REQUEST_ID);
  assert.deepEqual(JSON.parse(new TextDecoder().decode(result.bytes)),plan);
});

test('a transient submit timeout retries with the same idempotency key',async()=>{
  const requestIds=[];let submits=0;
  const result=await client.fetchPlannerWithRetry('{}',{
    baseUrl:BASE,requestId:REQUEST_ID,pollIntervalMs:0,sleep:async()=>{},
    fetchLimited:async(url,init)=>{
      if(url.endsWith('/api/plan-async')){
        submits++;requestIds.push(init.headers['X-Request-ID']);
        if(submits===1){const e=Error('AI planner: HTTP 504');e.status=504;throw e;}
        return response({jobId:JOB_ID,status:'queued'},202);
      }
      return response({status:'complete',plan});
    }
  });
  assert.equal(submits,2);
  assert.deepEqual(requestIds,[REQUEST_ID,REQUEST_ID]);
  assert.equal(result.jobId,JOB_ID);
});

test('transient status failures do not resubmit a queued planning job',async()=>{
  let submits=0,statusReads=0;
  const result=await client.fetchPlannerWithRetry('{}',{
    baseUrl:BASE,requestId:REQUEST_ID,pollIntervalMs:0,sleep:async()=>{},
    fetchLimited:async(url)=>{
      if(url.endsWith('/api/plan-async')){submits++;return response({jobId:JOB_ID,status:'queued'},202);}
      statusReads++;
      if(statusReads===1){const e=Error('status HTTP 504');e.status=504;throw e;}
      return response({status:'complete',plan});
    }
  });
  assert.equal(submits,1);
  assert.equal(statusReads,2);
  assert.equal(result.jobId,JOB_ID);
});

test('terminal async job failure is surfaced without another submit',async()=>{
  let submits=0;
  await assert.rejects(client.fetchPlannerWithRetry('{}',{
    baseUrl:BASE,requestId:REQUEST_ID,pollIntervalMs:0,sleep:async()=>{},
    fetchLimited:async(url)=>{
      if(url.endsWith('/api/plan-async')){submits++;return response({jobId:JOB_ID,status:'queued'},202);}
      return response({status:'failed',error:{message:'Visual Model provider unavailable'}});
    }
  }),/Visual Model provider unavailable/);
  assert.equal(submits,1);
});

test('malformed job receipts fail closed',async()=>{
  await assert.rejects(client.fetchPlannerWithRetry('{}',{
    baseUrl:BASE,requestId:REQUEST_ID,pollIntervalMs:0,sleep:async()=>{},
    fetchLimited:async()=>response({jobId:'not-a-uuid',status:'queued'},202)
  }),/invalid async job receipt/i);
});

test('planner deadline expires without resubmitting the accepted job',async()=>{
  let now=0,submits=0,statusReads=0;
  await assert.rejects(client.fetchPlannerWithRetry('{}',{
    baseUrl:BASE,requestId:REQUEST_ID,timeoutMs:1000,pollIntervalMs:500,
    now:()=>now,sleep:async(ms)=>{now+=ms;},
    fetchLimited:async(url)=>{
      if(url.endsWith('/api/plan-async')){submits++;return response({jobId:JOB_ID,status:'queued'},202);}
      statusReads++;return response({status:'running'});
    }
  }),/planning job .* exceeded/i);
  assert.equal(submits,1);
  assert.equal(statusReads,1);
});

test('planner honors Retry-After on rate-limited async submission',async()=>{
  const delays=[];let submits=0;
  const result=await client.fetchPlannerWithRetry('{}',{
    baseUrl:BASE,requestId:REQUEST_ID,pollIntervalMs:0,sleep:async(ms)=>{delays.push(ms);},
    fetchLimited:async(url)=>{
      if(url.endsWith('/api/plan-async')){
        submits++;
        if(submits===1){const e=Error('rate limited');e.status=429;e.retryAfterMs=60000;throw e;}
        return response({jobId:JOB_ID,status:'queued'},202);
      }
      return response({status:'complete',plan});
    }
  });
  assert.equal(submits,2);
  assert.deepEqual(delays,[60000,0]);
  assert.equal(result.jobId,JOB_ID);
});

test('public page loads the async client before app.js and no longer posts to the legacy synchronous route',()=>{
  const fs=require('node:fs');
  const path=require('node:path');
  const html=fs.readFileSync(path.join(__dirname,'../index.html'),'utf8');
  const app=fs.readFileSync(path.join(__dirname,'../app.js'),'utf8');
  const clientTag=html.indexOf('planner-client.js?v=');
  const coverageTag=html.indexOf('animation-coverage.js?v=');
  const appTag=html.indexOf('app.js?v=');
  assert.ok(clientTag>=0&&coverageTag>clientTag&&appTag>coverageTag,'planner client and coverage guard must load before the application');
  assert.ok(html.includes('app.js?v=1.4.13'),'PSD composition changes must invalidate the cached application script');
  const compositionTag=html.indexOf('source-composition.js?v=');
  assert.ok(compositionTag>coverageTag&&appTag>compositionTag,'PSD composition validator must load before the application');
  assert.match(app,/const PLAN_API = 'https:\/\/spine-plan-api\.spine-animator-f8692224\.workers\.dev'/);
  assert.match(app,/client\.fetchPlannerWithRetry\(body/);
  assert.doesNotMatch(app,/STUDIO\s*\+\s*['"]\/api\/plan['"]/);
  const requestStart=app.indexOf('const request = JSON.stringify({');
  const requestEnd=app.indexOf('});',requestStart);
  assert.ok(requestStart>=0&&requestEnd>requestStart,'planner request body must be present');
  const plannerRequest=app.slice(requestStart,requestEnd);
  assert.match(plannerRequest,/canvas:\s*\{\s*width:\s*source\.width,\s*height:\s*source\.height\s*\}/,
    'AI planner request must include original PSD canvas dimensions, not only the resized preview');
});
