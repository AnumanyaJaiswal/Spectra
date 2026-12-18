// Ab summary.ts is graph ko process karke ye information nikalegi.
// {
//   "nodeCount": 5,
//   "edgeCount": 3,
//   "representedRelationships": 3,
//   "isolatedNodes": 1,
//   "cycleGroupCount": 0
// }

import type { buildGraph } from './build-graph.js';

type Graph = ReturnType<typeof buildGraph>;

// Preserve snapshot identity and full-view exclusions, even for a focused graph.
export function summarizeGraph<T extends Graph>(graph: T) {
  const { nodes, edges, cycleGroups, ...metadata } = graph;
  const nodesByKind: Record<string, number> = {};
  const edgesByKind: Record<string, number> = {};
  let isolatedNodes = 0;
  let representedRelationships = 0;
  for (const node of nodes) {
    nodesByKind[node.kind] = (nodesByKind[node.kind] ?? 0) + 1;
    if (!node.incoming && !node.outgoing) isolatedNodes++;
  }
  for (const edge of edges) {
    edgesByKind[edge.kind] = (edgesByKind[edge.kind] ?? 0) + 1;
    representedRelationships += edge.count;
  }
  return {
    ...metadata,
    summary: {
      nodeCount: nodes.length,
      edgeCount: edges.length,
      representedRelationships,
      isolatedNodes,
      cycleGroupCount: cycleGroups.length,
      nodesByKind,
      edgesByKind,
    },
  };
}
