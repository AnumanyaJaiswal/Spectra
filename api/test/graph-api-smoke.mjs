import assert from 'node:assert/strict';

const [base, repo, analysis] = process.argv.slice(2);
if (!base || !repo || !analysis) throw new Error('Provide API base URL, repositoryId and analysisId');
const url = base.replace(/\/+$/, '') + '/repositories/' + encodeURIComponent(repo)
  + '/analyses/' + encodeURIComponent(analysis) + '/static/graph';
async function get(params, status = 200) {
  const res = await fetch(url + '?' + new URLSearchParams(params), { signal: AbortSignal.timeout(60000) });
  assert.equal(res.status, status, JSON.stringify(params) + ' returned HTTP ' + res.status);
  if (status === 200) return res.json();
}
for (const view of ['files', 'calls', 'inheritance']) {
  const full = await get({ view });
  const compact = await get({ view, format: 'summary' });
  assert.equal(compact.analysisId, analysis);
  assert.equal(compact.repositoryId, repo);
  assert.equal(compact.view, view);
  assert.equal(compact.commitSha, full.commitSha);
  assert.equal('nodes' in compact || 'edges' in compact, false);
  assert.equal(compact.summary.nodeCount, full.nodes.length);
  assert.equal(compact.summary.edgeCount, full.edges.length);
  assert.equal(compact.summary.representedRelationships, full.edges.reduce((n,e) => n + e.count, 0));
  assert.equal(compact.summary.cycleGroupCount, full.cycleGroups.length);
  assert.deepEqual(compact.omittedInFullView, full.omittedInFullView);
  const focus = full.edges[0]?.source ?? full.nodes[0]?.id;
  if (focus) {
    const near = await get({ view, focus, depth: 1, direction: 'both' });
    const ids = new Set([focus]);
    for (const e of full.edges) {
      if (e.source === focus) ids.add(e.target);
      if (e.target === focus) ids.add(e.source);
    }
    assert.deepEqual(new Set(near.nodes.map(n => n.id)), ids);
  }
  console.log(view, compact.summary);
}
await get({ direction: 'invalid' }, 400);
await get({ format: 'invalid' }, 400);
console.log('Graph API checks passed');
