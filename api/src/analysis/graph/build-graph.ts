// Database se humein do important cheezein milengi.
// - CodeSymbol — Graph ke nodes.
// - CodeRelationship — Graph ke edges.
// build-graph.ts inse ye graph generate karegi.

import type {
  CodeSymbol,
  CodeRelationship,
} from '../../generated/prisma/client.js';
import { cyclicGroups, neighborhood } from './topology.js';

export const kinds = {
  files: ['IMPORTS', 'EXPORTS', 'DEPENDS_ON'],
  calls: ['CALLS'],
  inheritance: ['EXTENDS', 'IMPLEMENTS'],
} satisfies Record<string, CodeRelationship['kind'][]>;
export type View = keyof typeof kinds;
export type Focus = { id: string; depth: number; direction: 'in' | 'out' | 'both' };
type SymbolRow = Pick<
  CodeSymbol,
  'id' | 'fileId' | 'qualifiedName' | 'kind' | 'startLine'
> & { name?: string; endLine?: number; filePath?: string };
type Relation = Pick<
  CodeRelationship,
  'sourceId' | 'targetId' | 'kind' | 'resolution' | 'line'
> & { metadata?: unknown };
type Link = {
  id: string;
  source: string;
  target: string;
  kind: Relation['kind'];
  count: number;
  lines: number[];
};

export function buildGraph(
  view: View,
  symbols: SymbolRow[],
  relations: Relation[],
  focus?: Focus,
) {
  const byId = new Map(symbols.map((s) => [s.id, s]));
  const files = new Map(
    symbols.filter((s) => s.kind === 'FILE').map((s) => [s.fileId, s]),
  );
  const selected = new Map<string, SymbolRow>();
  for (const s of symbols) {
    const include =
      view === 'files'
        ? s.kind === 'FILE'
        : view === 'calls'
          ? ['METHOD', 'FUNCTION', 'CONSTRUCTOR'].includes(s.kind)
          : ['CLASS', 'INTERFACE'].includes(s.kind);
    if (include) selected.set(s.id, s);
  }
  const grouped = new Map<string, Link>();
  const omitted = { external: 0, unresolved: 0, missing: 0 };
  const assets = { STYLE: 0, IMAGE: 0, FONT: 0, MEDIA: 0 };
  const allowed = new Set<Relation['kind']>(kinds[view]);
  for (const r of relations) {
    if (!allowed.has(r.kind)) continue;
    const meta = r.metadata;
    if (
      view === 'files' &&
      r.resolution === 'INFERRED' &&
      meta &&
      typeof meta === 'object' &&
      'classification' in meta &&
      meta.classification === 'ASSET' &&
      'assetKind' in meta &&
      typeof meta.assetKind === 'string' &&
      Object.hasOwn(assets, meta.assetKind)
    ) {
      assets[meta.assetKind as keyof typeof assets]++;
      continue;
    }
    if (r.resolution === 'EXTERNAL') {
      omitted.external++;
      continue;
    }
    if (r.resolution !== 'RESOLVED' || !r.targetId) {
      omitted.unresolved++;
      continue;
    }
    let a = byId.get(r.sourceId),
      b = byId.get(r.targetId);
    if (view === 'files') {
      a = a && files.get(a.fileId);
      b = b && files.get(b.fileId);
      // Local exports are declarations, not file dependencies.
      if (a && b && a.id === b.id && r.kind === 'EXPORTS') continue;
    }
    if (!a || !b) {
      omitted.missing++;
      continue;
    }
    selected.set(a.id, a);
    selected.set(b.id, b);
    const key = [a.id, r.kind, b.id].join(':');
    const link: Link = grouped.get(key) ?? {
      id: key,
      source: a.id,
      target: b.id,
      kind: r.kind,
      count: 0,
      lines: [],
    };
    link.count++;
    if (
      r.line !== null &&
      link.lines.length < 10 &&
      !link.lines.includes(r.line)
    )
      link.lines.push(r.line);
    grouped.set(key, link);
  }
  let edges = [...grouped.values()];
  let nodes = [...selected.values()].sort(
    (a, b) =>
      a.qualifiedName.localeCompare(b.qualifiedName) ||
      a.startLine - b.startLine ||
      a.id.localeCompare(b.id),
  );
  if (focus) {
    if (
      !Number.isInteger(focus.depth) ||
      focus.depth < 0 ||
      focus.depth > 10 ||
      !['in', 'out', 'both'].includes(focus.direction)
    )
      throw new Error('Expected depth 0..10 and in, out or both');
    const ids = nodes.map((n) => n.id);
    const keep = neighborhood(
      ids,
      edges,
      focus.id,
      focus.depth,
      focus.direction === 'in',
    );
    // Union upstream and downstream paths without switching direction mid-path.
    if (focus.direction === 'both') {
      for (const id of neighborhood(ids, edges, focus.id, focus.depth, true))
        keep.add(id);
    }
    nodes = nodes.filter((n) => keep.has(n.id));
    edges = edges.filter((e) => keep.has(e.source) && keep.has(e.target));
  }
  const degrees = new Map(
    nodes.map((n) => [n.id, { incoming: 0, outgoing: 0 }]),
  );
  for (const e of edges) {
    degrees.get(e.source)!.outgoing++;
    degrees.get(e.target)!.incoming++;
  }
  return {
    view,
    focus: focus ?? null,
    omittedInFullView:
      view === 'files'
        ? {
            ...omitted,
            assets: Object.values(assets).reduce((a, b) => a + b, 0),
          }
        : omitted,
    assetKindsInFullView: view === 'files' ? assets : undefined,
    nodes: nodes.map((n) => ({
      ...n,
      displayName:
        n.kind === 'FILE'
          ? (n.filePath || n.qualifiedName).split('/').pop() || n.qualifiedName
          : n.name || n.qualifiedName,
      ...degrees.get(n.id)!,
    })),
    edges,
    cycleGroups: cyclicGroups(
      nodes.map((n) => n.id),
      edges,
    ),
  };
}