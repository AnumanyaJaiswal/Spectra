import { it, expect } from 'vitest';
import { buildGraph } from '../graph/build-graph.js';
import { summarizeGraph } from '../graph/summary.js';

const rows = ['a', 'b', 'c', 'd', 'e', 'f'].map((id) => ({
  id, fileId: id, qualifiedName: id, kind: 'FUNCTION' as const, startLine: 1,
}));
const links = ['ab', 'bc', 'bc', 'dc', 'ce'].map((pair) => ({
  sourceId: pair[0]!, targetId: pair[1]!, kind: 'CALLS' as const,
  resolution: 'RESOLVED' as const, line: 1,
}));
function focus(depth: number) {
  return buildGraph('calls', rows, links, { id: 'b', depth, direction: 'both' });
}
it('separates grouped edges from raw records and preserves snapshot identity', () => {
  const s = summarizeGraph({ ...buildGraph('calls', rows, links), analysisId: 'x' });
  expect(s.analysisId).toBe('x');
  expect(s.summary).toEqual({
    nodeCount: 6, edgeCount: 4, representedRelationships: 5, isolatedNodes: 1,
    cycleGroupCount: 0, nodesByKind: { FUNCTION: 6 }, edgesByKind: { CALLS: 4 },
  });
  expect('nodes' in s || 'edges' in s || 'cycleGroups' in s).toBe(false);
});
it('keeps original arrows and excludes sibling callers', () => {
  expect(focus(2).nodes.map(n => n.id)).toEqual(['a', 'b', 'c', 'e']);
  expect(focus(1).edges.map(e => e.source + e.target)).toEqual(['ab', 'bc']);
});
it('supports zero depth', () => {
  expect(focus(0).nodes.map(n => n.id)).toEqual(['b']);
  expect(focus(0).edges).toHaveLength(0);
});
it('counts cycles while preserving full-view omissions', () => {
  const g = buildGraph('calls', rows, [
    ...links, { ...links[0]!, sourceId: 'b', targetId: 'a' },
    { ...links[0]!, sourceId: 'f', resolution: 'UNRESOLVED', targetId: null },
  ], { id: 'b', direction: 'both', depth: 1 });
  expect(summarizeGraph(g).summary.cycleGroupCount).toBe(1);
  expect(summarizeGraph(g).omittedInFullView.unresolved).toBe(1);
});
it('handles empty snapshots and rejects invalid focus', () => {
  expect(summarizeGraph(buildGraph('files', [], [])).summary.nodeCount).toBe(0);
  expect(() => focus(11)).toThrow();
  expect(() => buildGraph('calls', [], [], { id: 'x', depth: 1, direction: 'both' })).toThrow();
});
