import test from 'node:test'
import assert from 'node:assert/strict'
import { definition, site, validRange, resolveJump, reveal } from '../src/features/graphs/utils/sourceJump.js'

const graph = { repositoryId:'R', analysisId:'S', commitSha:'abc' }
const caller = { id:'A',kind:'METHOD',fileId:'fa',filePath:'src/a.ts',startLine:4,endLine:12 }
const tree = { analysisId:'S',commitSha:'abc',entries:[
  {id:'fa',path:'src/a.ts',type:'blob'}, {id:'fb',path:'other/a.ts',type:'blob'},
  {id:'fc',path:'large.ts',type:'blob',skipReason:'TOO_LARGE'},
  {id:'fd',path:'src',type:'tree'},
]}
const jump = definition(graph,caller)
const resolve = (target, files=tree) => resolveJump(target,'R','S',files,'abc')
test('definition uses file ID, not symbol ID or basename',()=>{
  assert.equal(resolve(jump).file.id,'fa')
  assert.deepEqual([jump.start,jump.end],[4,12])
  assert.ok(resolve({...jump,fileId:'fb'}).error)
})
test('call site uses caller, checks recorded line and preserves multiple sites',()=>{
  const edge = {source:'A',target:'B',kind:'CALLS',lines:[6,9]}
  for(const line of edge.lines){
    const target = site(graph,caller,edge,line)
    assert.equal(target.kind,'Call site')
    assert.equal(resolve(target).file.id,'fa')
    assert.equal(target.end,line)
  }
  assert.equal(site(graph,caller,edge,7),null)
  assert.equal(site(graph,{...caller,id:'B'},edge,6),null)
})
test('route uses exact snapshot path and files open at line one',()=>{
  assert.equal(resolve({...jump,fileId:null,path:'other/a.ts'}).file.id,'fb')
  assert.equal(definition(graph,{...caller,kind:'FILE'}).end,1)
})
test('reject missing, skipped, directory and stale targets',()=>{
  for(const change of [{fileId:'x'},{fileId:'fc',path:'large.ts'},{fileId:'fd',path:'src'},
    {repositoryId:'X'},{analysisId:'Y'},{commitSha:'old'}]) assert.ok(resolve({...jump,...change}).error)
  assert.ok(resolve(jump,{...tree,analysisId:'old'}).error)
  assert.ok(resolve(jump,{...tree,commitSha:'old'}).error)
})
test('invalid and out-of-bounds ranges never silently clamp',()=>{
  for (const pair of [[0,2],[1,0],[-1,3],[2.5,4],[2,NaN],[4,3],[1,101],[null,3]])
    assert.equal(validRange(...pair,100),false)
})
test('Monaco selects whole range and centers definition start',()=>{
  const log=[]
  const editor = {getModel:()=>({getLineCount:()=>12,getLineMaxColumn:()=>22}),
    setSelection:r=>log.push(r),revealLineInCenter:l=>log.push(l),focus:()=>log.push('focus')}
  assert.equal(reveal(editor,{...jump,end:13}),false)
  assert.equal(reveal(editor,jump),true)
  assert.deepEqual(log,[{startLineNumber:4,startColumn:1,endLineNumber:12,endColumn:22},4,'focus'])
})
