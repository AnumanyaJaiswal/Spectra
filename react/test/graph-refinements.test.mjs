import { test } from 'node:test'
import assert from 'node:assert/strict'
import { preview, priority } from '../src/features/graphs/utils/priority.js'
import { callbackName } from '../src/features/graphs/utils/callback.js'
import { callIndex, callLayout } from '../src/features/graphs/utils/callView.js'

const node = filePath => ({id:filePath,filePath,qualifiedName:filePath})
const files = Array.from({length:125},(_,i) => node('api/src/f'+i+'.ts'))
const specs = Array.from({length:120},(_,i) => node('api/src/f'+i+'.spec.ts'))
const main = node('api/src/main.ts')
const custom = node('custom/run.ts')
const graph = {view:'files',nodes:[...specs,...files,main,custom],entries:new Set([custom.id]),
  edges:specs.map((s,i)=>({source:s.id,target:files[i].id,kind:'IMPORTS'}))}
test('test-first input cannot displace startup files or application code',()=>{
  const view=preview(graph)
  assert.equal(view.nodes.length,100)
  assert.ok(view.nodes.includes(main) && view.nodes.includes(custom))
  assert.equal(view.nodes.some(n=>specs.includes(n)),false)
  assert.equal(view.edges.length,0)
})
test('manual test focus and spare slots retain test relationships',()=>{
  assert.equal(preview(graph,specs[0].id).edges.length,1)
  assert.equal(preview({...graph,nodes:[files[0],specs[0]]}).edges.length,1)
})
test('cross-language tests and normal names',()=>{
  for(const p of ['tests/a.js','src/__tests__/a.ts','a.test.jsx','test_auth.py','mod_test.go','FooTest.java','api/test']) assert.equal(priority(node(p)),5)
  assert.notEqual(priority(node('src/contest.ts')),5)
})
test('focused call selection respects production neighbors at equal depth',()=>{
  const g={...graph,view:'calls',edges:graph.nodes.filter(n=>n!==main).map(n=>({source:main.id,target:n.id,kind:'CALLS'}))}
  const model=callLayout(g,callIndex(g),main.id)
  assert.equal(model.nodes.length,100)
  assert.ok(model.nodes.every(n=>priority(n.data)!==5))
})
const cb = {name:'<anonymous@1:11>',startLine:1,filePath:'src/users.ts',qualifiedName:'users.load.<anonymous@1:11>'}
test('focused context identifies real call sites, keeps original identity',()=>{
  assert.equal(callbackName(cb,['items.map(x => x.id)']),'items.map callback · users.ts:1:11')
  assert.equal(cb.name,'<anonymous@1:11>')
  assert.equal(callbackName({...cb,name:'named'},[]),null)
})
test('unavailable source and line mismatch fall back to owner and location',()=>{
  assert.equal(callbackName(cb),'load callback · users.ts:1:11')
  assert.equal(callbackName({...cb,startLine:2},['items.map(x => x.id)']),callbackName(cb))
})
