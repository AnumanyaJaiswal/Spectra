import test from 'node:test'
import assert from 'node:assert/strict'
import {fileIndex,fileLayout,fileView} from '../src/features/graphs/utils/fileView.js'
const nodes=['app/a.js','app/b.js','lib/a.js','main.js'].map((qualifiedName,i)=>({id:String(i),qualifiedName,kind:'FILE'}))
const edges=['01','10','12','02','23','33'].map(pair=>({source:pair[0],target:pair[1],kind:'IMPORTS',count:1}))
const graph={view:'files',nodes,edges,cycleGroups:[['0','1'],['3']]}
const ix=fileIndex(graph)
test('groups duplicate basenames by parent and aggregates inter-folder links',()=>{
  assert.equal(ix.folders.nodes.length,3)
  assert.equal(ix.folders.edges.length,2)
  assert.equal(ix.folders.edges[0].count,2)
  assert.equal(ix.groups.get('.').files.length,1)
})
test('folder drill-down retains only internal links',()=>{
  const g=fileView(graph,ix,'files','app','')
  assert.equal(g.nodes.length,2)
  assert.equal(g.edges.length,2)
})
test('separates cycle groups and self loops',()=>{
  assert.equal(fileView(graph,ix,'cycles','','').edges.length,3)
  assert.equal(fileView(graph,ix,'cycles','','0').edges.length,2)
  assert.equal(fileView(graph,ix,'cycles','','1').edges.length,1)
})
test('incoming vs outgoing and original edge direction',()=>{
  assert.equal(fileLayout(graph,ix,'2','LR','in').edges.length,2)
  const out=fileLayout(graph,ix,'2','LR','out')
  assert.equal(out.edges.length,1)
  assert.equal(out.edges[0].target,'3')
  assert.equal(out.edges[0].style.stroke,'#0369a1')
})
test('red only for edges inside the same cyclic group',()=>{
  const g=fileLayout(graph,ix,'','LR','both')
  assert.equal(g.edges.filter(e=>e.style.stroke==='#be123c').length,3)
  assert.equal(graph.nodes[0].cyclic,undefined)
})
