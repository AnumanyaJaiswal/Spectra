import test from 'node:test'
import assert from 'node:assert/strict'
import { architecture, packageRoot, sameSnapshot, roleHint } from '../src/features/graphs/utils/architecture.js'
import { layout } from '../src/features/graphs/utils/layout.js'

const packages = [{root: 'api', manifestPath:'api/package.json', manifestPaths:['api/package.json'],
  entryPoints:[{path:'api/src/main.ts', reason:'bootstrap'}],
  frameworks:[{name:'NestJS', status:'source-supported', evidence:['api/src/main.ts']}],
  databases:[{provider:'postgresql', evidence:'api/prisma/schema.prisma'}]},
  {root:'api/shared'}, {root:'cli',language:'Rust'}]
const files = {
  nodes: ['api/src/main.ts','api/shared/mod.ts','api/src/router.ts'].map((filePath,i)=>({id:String(i),filePath})),
  edges: [
    {source:'0',target:'1',kind:'IMPORTS',lines:[3],count:2},
    {source:'2',target:'1',kind:'EXPORTS',count:1},
    {source:'2',target:'0',kind:'DEPENDS_ON'},
    {source:'0',target:'missing',kind:'IMPORTS'},
  ],
}
const routes = [{file:'api/src/router.ts',path:null,method:'GET'}]
const empty = {nodes:[],edges:[]}

test('nearest root uses directory boundaries', () => {
  const roots = new Set(['api','api/shared'])
  assert.equal(packageRoot('api/shared/x/y.ts',roots),'api/shared')
  assert.equal(packageRoot('api/shared2/a.ts',roots),'api')
  assert.equal(packageRoot('api2/x.ts',roots),'.')
  assert.equal(packageRoot('index.ts',roots),'.')
})
test('aggregate directed links, retain internal evidence, ignore missing endpoints', () => {
  const g = architecture(packages,files,routes)
  assert.equal(g.edges.length,1)
  assert.equal(g.edges[0].source,'packages:api')
  assert.equal(g.edges[0].target,'packages:api/shared')
  assert.equal(g.edges[0].count,3)
  assert.equal(g.nodes[0].relations.length,3)
  assert.deepEqual(g.nodes[0].relations[0].lines,[3])
  assert.equal(g.nodes[0].routes[0].path,null)
  assert.equal(g.nodes[0].facts.filter(f=>f.label==='Manifest').length,1)
})
test('folder mode uses actual directories and retains file path evidence', () => {
  const g = architecture(packages,files,routes,'folders')
  assert.equal(g.edges[0].source,'folders:api/src')
  assert.equal(g.edges[0].target,'folders:api/shared')
  assert.equal(g.nodes.find(n=>n.qualifiedName==='api/src').routes.length,1)
})
test('configuration and inferred roles never create graph arrows', () => {
  const g = architecture(packages,empty,[])
  assert.equal(g.edges.length,0)
  assert.equal(g.nodes[0].hint,'HTTP')
  assert.ok(g.nodes[0].facts.some(f=>f.path==='api/prisma/schema.prisma'))
  assert.equal(roleHint({frameworks:[{name:'React',status:'declared'}]},[]),'Unclassified')
  assert.equal(roleHint({frameworks:[{name:'React',status:'source-supported'}]},[]),'UI')
})
test('non-web disconnected package remains selectable in layout', () => {
  const g = architecture(packages,files,[])
  const preview = layout(g,'packages:cli')
  assert.equal(preview.nodes.length,1)
  assert.equal(preview.nodes[0].data.hint,'Unclassified')
  assert.equal(preview.edges.length,0)
})
test('empty and partial sources remain usable', () => {
  assert.equal(architecture([],empty,[]).nodes.length,0)
  assert.equal(architecture([],empty,routes).nodes[0].kind,'ROOT FILES')
  assert.equal(architecture([],files,[],'folders').edges.length,1)
})
test('exclude wrong analysis, repo and graph views', () => {
  const scope=['static','R','A','time']
  const data={repositoryId:'R',analysisId:'A',view:'files'}
  assert.equal(sameSnapshot(data,scope,'graph'),true)
  assert.equal(sameSnapshot({analysisId:'B'},scope,'routes'),false)
  assert.equal(sameSnapshot({...data,repositoryId:'Q'},scope,'graph'),false)
  assert.equal(sameSnapshot({...data,view:'calls'},scope,'graph'),false)
})
