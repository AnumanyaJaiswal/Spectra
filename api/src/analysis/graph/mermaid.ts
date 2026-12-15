// Ye file graph ke JSON data ko Mermaid diagram syntax mein convert karegi.
// Future frontend mein hum Mermaid renderer ya kisi interactive graph library ke through diagrams display kar sakte hain.

import type { buildGraph } from './build-graph.js';

export function mermaid(graph: ReturnType<typeof buildGraph>) {
  if (graph.nodes.length > 80 || graph.edges.length > 150)
    throw new Error(
      'Use JSON or focus on a smaller neighborhood (80 nodes / 150 edges)',
    );
  const names = new Map(graph.nodes.map((n, i) => [n.id, 'n' + i]));
  const lines = ['flowchart TD'];
  if (!graph.nodes.length) lines.push('  empty["No matching symbols"]');
  for (const n of graph.nodes) {
    // Treat repository text as data, never Mermaid syntax.
    const label = n.qualifiedName
      .replace(/[^\p{L}\p{M}\p{N} ._/:+-]/gu, '_')
      .slice(-100);
    lines.push(
      '  ' + names.get(n.id) + '["' + label + ' L' + n.startLine + '"]',
    );
  }
  for (const e of graph.edges)
    lines.push(
      '  ' +
        names.get(e.source) +
        ' -->|' +
        e.kind +
        ' x' +
        e.count +
        '| ' +
        names.get(e.target),
    );
  return lines.join('\n');
}