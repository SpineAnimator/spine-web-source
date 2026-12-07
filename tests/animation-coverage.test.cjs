const test=require('node:test');
const assert=require('node:assert/strict');
const {validateAnimationCoverage}=require('../animation-coverage.js');

const source={layers:[
  {id:'title'},{id:'rays'},{id:'stars'},
  {id:'button-frame'},{id:'button-label'},{id:'background'}
]};

function plan({moving=['button-frame','button-label'],roles={
  title:'primary',rays:'effects',stars:'effects',
  'button-frame':'ui','button-label':'ui',background:'static'
},parts=null}={}){
  const analysisParts=parts||source.layers.map(layer=>({
    id:layer.id,kind:layer.id,motionRole:roles[layer.id],layerIds:[layer.id]
  }));
  return{
    analysis:{subject:{kind:'scene',confidence:.98},parts:analysisParts,warnings:[]},
    scene:{
      nodes:source.layers.map(layer=>({id:'node-'+layer.id,asset:layer.id})),
      clips:[{id:'win',duration:2,tracks:moving.map(target=>({
        target:'node-'+target,property:'scaleX',
        keys:[{time:0,value:1},{time:1,value:1.1},{time:2,value:1}]
      }))}]
    }
  };
}

test('rejects a button-only win animation when title and effect layers are classified as animated',()=>{
  assert.throws(()=>validateAnimationCoverage(plan(),source,'create win animation'),/primary.*title|title.*animated/i);
});

test('accepts a win animation that moves title, rays, stars and UI while leaving the background static',()=>{
  const result=validateAnimationCoverage(plan({moving:['title','rays','stars','button-frame','button-label']}),source,'create win animation');
  assert.equal(result.ok,true);
  assert.deepEqual(result.staticLayerIds,['background']);
  assert.equal(result.animatedLayerIds.length,5);
});

test('rejects visual analysis that omits a source layer',()=>{
  const p=plan({
    moving:['title','rays','stars','button-frame','button-label'],
    parts:plan().analysis.parts.filter(part=>part.id!=='stars')
  });
  assert.throws(()=>validateAnimationCoverage(p,source,'create win animation'),/every source layer/i);
});

test('rejects a grouped effects part when one of its source layers has no track',()=>{
  const p=plan({
    moving:['title','rays','button-frame','button-label'],
    parts:[
      {id:'headline',kind:'title',motionRole:'primary',layerIds:['title']},
      {id:'light-effects',kind:'rays and stars',motionRole:'effects',layerIds:['rays','stars']},
      {id:'buttons',kind:'buttons',motionRole:'ui',layerIds:['button-frame','button-label']},
      {id:'background',kind:'background',motionRole:'static',layerIds:['background']}
    ]
  });
  assert.throws(()=>validateAnimationCoverage(p,source,'create win animation'),/no changing track.*stars/i);
});

test('rejects celebration plans without an animated effects role',()=>{
  const p=plan({moving:['title','button-frame','button-label'],roles:{
    title:'primary',rays:'static',stars:'static',
    'button-frame':'ui','button-label':'ui',background:'static'
  }});
  assert.throws(()=>validateAnimationCoverage(p,source,'create win animation'),/effects role/i);
});


test('rejects opacity keys outside the normalized 0..1 range',()=>{
  const p=plan({moving:['title','rays','stars','button-frame','button-label']});
  p.scene.clips[0].tracks[0].property='opacity';
  p.scene.clips[0].tracks[0].keys[1].value=2;
  assert.throws(()=>validateAnimationCoverage(p,source,'create win animation'),/opacity keys must be 0\\.\\.1/);
});

test('ordinary motion requests do not require celebration-specific roles',()=>{
  const ordinarySource={layers:[{id:'character'},{id:'background'}]};
  const ordinaryPlan={
    analysis:{subject:{kind:'character',confidence:1},parts:[
      {id:'body',kind:'body',motionRole:'primary',layerIds:['character']},
      {id:'background',kind:'background',motionRole:'static',layerIds:['background']}
    ],warnings:[]},
    scene:{
      nodes:[{id:'body-node',asset:'character'},{id:'bg-node',asset:'background'}],
      clips:[{id:'wave',duration:1,tracks:[
        {target:'body-node',property:'rotation',keys:[{time:0,value:0},{time:1,value:12}]}
      ]}]
    }
  };
  assert.equal(validateAnimationCoverage(ordinaryPlan,ordinarySource,'make the character wave').ok,true);
});
