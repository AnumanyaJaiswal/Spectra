import type { FileAnalysisResult } from '../../types/analysis.types.js';

export function jvmRole(path: string) {
  if (/(?:^|\/)[^/]+\.gradle\.kts$/i.test(path)) return 'configuration';
  if (/(?:^|\/)src\/(?:test|testFixtures|[\w]+Test)\//.test(path))
    return 'testing';
  if (/(?:^|\/)src\/main\//.test(path)) return 'application';
  if (
    /(?:^|\/)(?:tests?|androidTest|integrationTest)\//i.test(path) ||
    /(?:Test|Tests|Spec|IT)\.(?:kt|java)$/.test(path)
  )
    return 'testing';
  return 'application';
}

function bucket() {
  return {
    files: 0,
    relationships: 0,
    resolved: 0,
    external: 0,
    unresolved: 0,
    inferred: 0,
  };
}
export function jvmReport(files: FileAnalysisResult[]) {
  const groups = {
    application: bucket(),
    testing: bucket(),
    configuration: bucket(),
  };
  const classified: Record<string, number> = {};
  for (const f of files) {
    if (f.language !== 'JAVA' && f.language !== 'KOTLIN') continue;
    const g = groups[jvmRole(f.path)];
    g.files++;
    for (const e of f.relationships) {
      g.relationships++;
      switch (e.resolution) {
        case 'RESOLVED':
          g.resolved++;
          break;
        case 'EXTERNAL':
          g.external++;
          break;
        case 'UNRESOLVED':
          g.unresolved++;
          break;
        case 'INFERRED':
          g.inferred++;
          break;
      }
      const label = e.metadata?.jvmRule;
      if (typeof label === 'string')
        classified[label] = (classified[label] ?? 0) + 1;
    }
  }
  return { ...groups, classified };
}
