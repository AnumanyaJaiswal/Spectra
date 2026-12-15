import { it, expect } from 'vitest';
import {
  discoverPackages,
  declaredExternal,
  assetKind,
} from '../resolution/import-policy.js';
import { AnalysisService } from '../analysis.service.js';
import { ParserRegistryService } from '../parsers/parser-registry.service.js';
import { TypeScriptParser } from '../parsers/typescript.parser.js';
const registry = new ParserRegistryService();
registry.register(new TypeScriptParser());
const analyzer = new AnalysisService(registry);
const manifest = (path: string) => ({
  path,
  id: path,
  skipReason: null,
  size: null,
});
const input = (path: string, content: string) => ({
  path,
  content,
  fileId: path,
  sha: path,
  analysisId: 'test',
});
it('reads four dependency groups and respects the nearest package', async () => {
  const { scopes } = await discoverPackages(
    [manifest('package.json'), manifest('web/package.json')],
    async (id) =>
      JSON.stringify(
        id === 'package.json'
          ? { dependencies: { server: '1' } }
          : {
              dependencies: { react: '1' },
              devDependencies: { '@scope/lib': '1' },
              optionalDependencies: { opt: '1' },
              peerDependencies: { peer: '1' },
            },
      ),
  );
  for (const spec of ['react/jsx-runtime', '@scope/lib/x', 'opt', 'peer'])
    expect(declaredExternal(spec, 'web/src/main.ts', scopes)).toBe(true);
  expect(declaredExternal('server', 'web/a.ts', scopes)).toBe(false);
  expect(declaredExternal('server', 'other/a.ts', scopes)).toBe(true);
});
it('avoids labeling local workspace dependencies as npm externals', async () => {
  const { scopes } = await discoverPackages(
    [manifest('package.json'), manifest('ui/package.json')],
    async (id) =>
      JSON.stringify(
        id === 'package.json'
          ? {
              dependencies: {
                ui: '1',
                local: 'file:../lib',
                core: 'workspace:*',
              },
            }
          : { name: 'ui' },
      ),
  );
  for (const spec of ['ui', 'local', 'core'])
    expect(declaredExternal(spec, 'a.ts', scopes)).toBe(false);
});
it('reports invalid manifests and recognizes builtins', async () => {
  const r = await discoverPackages([manifest('package.json')], async () => '{');
  expect(r.warnings).toEqual(['package.json']);
  expect(declaredExternal('node:fs', 'a.ts')).toBe(true);
  expect(declaredExternal('path', 'a.ts')).toBe(true);
});
it('classifies query suffixes without guessing missing scripts', () => {
  expect(
    [
      './a.css',
      '../i.SVG?url',
      './a.jpg#x',
      'a.png',
      'a.woff2',
      'a.mp4',
      'missing.js',
    ].map(assetKind),
  ).toEqual(['STYLE', 'IMAGE', 'IMAGE', 'IMAGE', 'FONT', 'MEDIA', undefined]);
});
it('preserves local alias precedence and missing targets', async () => {
  const {
    parsed: [a],
  } = await analyzer.analyzeRepository(
    [
      input(
        'a.ts',
        "import 'react'; import 'foo'; import './missing'; import './image.png'",
      ),
      input('src/x.ts', 'export const n=1'),
    ],
    { paths: { react: ['src/x.ts'] }, externalPackages: ['react'] },
  );
  expect(
    a.relationships
      .filter((r) => r.kind === 'IMPORTS')
      .map((r) => r.resolution),
  ).toEqual(['RESOLVED', 'UNRESOLVED', 'UNRESOLVED', 'INFERRED']);
});
it('uses one default value per object or factory export and preserves named defaults', async () => {
  const { parsed } = await analyzer.analyzeRepository([
    input('o.ts', 'const a=1; export default ({a,b:2} as const)'),
    input('v.ts', 'export default defineConfig({})'),
    input('x.ts', 'const x=1; export default x'),
    input('b.ts', "export {default as obj} from './o'"),
  ]);
  expect(parsed[0].symbols.at(-1)?.metadata).toMatchObject({
    form: 'OBJECT',
    keys: ['a', 'b'],
  });
  expect(parsed[1].symbols.at(-1)?.metadata).toMatchObject({
    form: 'CALL_RESULT',
    factory: 'defineConfig',
  });
  expect(parsed[2].symbols).toHaveLength(2);
  expect(
    parsed[3].relationships.find((r) => r.kind === 'EXPORTS')?.targetId,
  ).toBe(parsed[0].symbols.at(-1)?.id);
  expect(
    parsed[1].relationships.find((e) => e.kind === 'CALLS')?.resolution,
  ).toBe('UNRESOLVED');
});