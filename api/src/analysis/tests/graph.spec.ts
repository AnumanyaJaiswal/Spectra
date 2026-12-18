import { it, expect } from 'vitest';
import { buildGraph } from '../graph/build-graph.js';
import { mermaid } from '../graph/mermaid.js';
import { cyclicGroups } from '../graph/topology.js';

type S = Parameters<typeof buildGraph>[1][number];
type E = Parameters<typeof buildGraph>[2][number];
function sym(id: string, kind: S['kind'] = 'FUNCTION', fileId = id): S {
  return { id, kind, fileId, qualifiedName: id, startLine: 1 };
}
function edge(
  sourceId: string,
  targetId: string | null,
  kind: E['kind'] = 'CALLS',
  line = 2,
): E {
  return {
    sourceId,
    targetId,
    kind,
    line,
    resolution: targetId ? 'RESOLVED' : 'UNRESOLVED',
  };
}
const abc = ['a', 'b', 'c'].map((id) => sym(id));
it('groups two call sites into one link', () => {
  const g = buildGraph('calls', abc, [
    edge('a', 'b'),
    edge('a', 'b', 'CALLS', 7),
  ]);
  expect(g.edges).toMatchObject([{ count: 2, lines: [2, 7] }]);
  expect(g.nodes[0].outgoing).toBe(1);
  expect(g.nodes[2].incoming).toBe(0);
});
it('keeps re-exports and cyclic imports but drops local exports', () => {
  const g = buildGraph(
    'files',
    [sym('a', 'FILE'), sym('b', 'FILE'), sym('f', 'FUNCTION', 'b')],
    [
      edge('a', 'f', 'EXPORTS'),
      edge('b', 'f', 'EXPORTS'),
      edge('b', 'a', 'IMPORTS'),
    ],
  );
  expect(g.edges).toHaveLength(2);
  expect(g.cycleGroups).toEqual([['a', 'b']]);
});
it('keeps recursion separate from downstream nodes', () => {
  expect(
    buildGraph('calls', abc, [edge('a', 'a'), edge('a', 'b')]).cycleGroups,
  ).toEqual([['a']]);
});
it('does not fabricate targets', () => {
  const g = buildGraph('calls', abc, [
    edge('a', null),
    { ...edge('a', null), resolution: 'EXTERNAL' },
    edge('a', 'unknown'),
  ]);
  expect(g.omittedInFullView).toEqual({
    external: 1,
    unresolved: 1,
    missing: 1,
  });
  expect(g.edges).toHaveLength(0);
});
it('filters inheritance', () => {
  const g = buildGraph(
    'inheritance',
    [sym('a', 'CLASS'), sym('b', 'INTERFACE'), sym('c', 'CLASS')],
    [edge('a', 'b', 'IMPLEMENTS'), edge('a', 'c', 'EXTENDS'), edge('a', 'b')],
  );
  expect(g.edges.map((e) => e.kind)).toEqual(['IMPLEMENTS', 'EXTENDS']);
});
it('traces callers and callees without reversing arrows', () => {
  const links = [edge('a', 'b'), edge('b', 'c')];
  for (const direction of ['in', 'out'] as const) {
    const g = buildGraph('calls', abc, links, { id: 'b', depth: 1, direction });
    expect(g.edges).toMatchObject([
      direction === 'in'
        ? { source: 'a', target: 'b' }
        : { source: 'b', target: 'c' },
    ]);
  }
  expect(() =>
    buildGraph('calls', abc, links, { id: 'z', depth: 2, direction: 'in' }),
  ).toThrow();
});
it('handles long chains without recursive DFS', () => {
  const ids = Array.from({ length: 12000 }, (_, i) => String(i));
  expect(
    cyclicGroups(
      ids,
      ids.slice(1).map((target, i) => ({ source: ids[i], target })),
    ),
  ).toEqual([]);
});
it('keeps navigation and stable edge IDs for file-level calls', () => {
  const file = { ...sym('a', 'FILE'), filePath: 'Backend/server.js', endLine: 120 };
  const fn = { ...sym('b', 'FUNCTION', 'a'), name: 'start', endLine: 12 };
  const graph = buildGraph('calls', [file, fn], [edge('a', 'b')]);
  expect(graph.nodes[0].displayName).toBe('server.js');
  expect(graph.nodes[1].endLine).toBe(12);
  expect(graph.edges[0].id).toBe('a:CALLS:b');
});

it('sanitizes Mermaid labels and limits large diagrams', () => {
  const graph = buildGraph('calls', [sym('bad"]\nclick <tag>')], []);
  expect(mermaid(graph)).not.toContain('<tag>');
  expect(mermaid(graph).split('\n')).toHaveLength(2);
  expect(() =>
    mermaid({ ...graph, nodes: Array(81).fill(graph.nodes[0]) }),
  ).toThrow();
});