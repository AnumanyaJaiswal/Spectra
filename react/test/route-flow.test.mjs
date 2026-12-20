import test from 'node:test'
import assert from 'node:assert/strict'
import { matchingRoutes, entryProblem } from '../src/features/graphs/utils/routeFlow.js'
import { callIndex, callLayout } from '../src/features/graphs/utils/callView.js'

const routes = ['GET','POST','GET','GET'].map((method,i) => ({
  method, path: i === 3 ? null : '/users/:id', file: i + '.ts', handler: 'find', handlerId: String(i),
}))
const graph = {
  repositoryId: 'R', analysisId: 'A', view: 'calls', cycleGroups: [],
  nodes: ['0','1','2','3','4'].map(id => ({ id, qualifiedName: 'find' })),
  edges: ['01','12','23','40'].map(([source,target]) => ({ source,target,kind:'CALLS' })),
}
test('duplicate paths retain original indexes under filtering', () => {
  assert.deepEqual(matchingRoutes(routes,' USERS ','GET'),[0,2])
  assert.deepEqual(matchingRoutes(routes,'','POST'),[1])
  assert.deepEqual(matchingRoutes(routes,'2.ts',''),[2])
})
test('dynamic routes, empty reports and no matches', () => {
  assert.deepEqual(matchingRoutes(routes,'dynamic',''),[3])
  assert.deepEqual(matchingRoutes([],'',''),[])
  assert.deepEqual(matchingRoutes(routes,'absent',''),[])
})
test('reject wrong snapshot, repository or graph type', () => {
  for (const override of [{analysisId:'B'},{repositoryId:'X'},{view:'files'}])
    assert.ok(entryProblem({...graph,...override},routes[0],'R','A'))
})
test('missing IDs and omitted symbols never fall back to matching names', () => {
  for (const handlerId of [null,undefined,'missing'])
    assert.ok(entryProblem(graph,{handler:'find',handlerId},'R','A'))
})
test('handler starts outgoing depth two without upstream or third hop', () => {
  assert.equal(entryProblem(graph,routes[0],'R','A'),null)
  const model = callLayout(graph,callIndex(graph),routes[0].handlerId,'LR','out',2)
  assert.deepEqual(model.nodes.map(n=>n.id).sort(),['0','1','2'])
  assert.equal(model.nodes.find(n=>n.data.focused).id,'0')
})
