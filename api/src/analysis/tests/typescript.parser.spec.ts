import { describe, expect, it } from 'vitest';

import {
  TypeScriptParser,
} from '../parsers/typescript.parser.js';

import {
  ParserRegistryService,
} from '../parsers/parser-registry.service.js';

import {
  AnalysisService,
} from '../analysis.service.js';

import type {
  SourceFileInput,
} from '../types/analysis.types.js';

function createFile(
  path: string,
  content: string,
): SourceFileInput {
  return {
    fileId: 'file-1',

    analysisId: 'analysis-1',

    path,

    sha: 'abc123',

    content,
  };
}

describe('TypeScriptParser', () => {
  const parser = new TypeScriptParser();

  it('parses TypeScript files', async () => {
    const file = createFile(
      'src/main.ts',
      'function add(a: number, b: number) { return a + b; }',
    );

    const result = await parser.parse(file);

    expect(result.language).toBe('TYPESCRIPT');

    expect(result.parser).toBe('typescript-compiler');

    expect(result.diagnostics).toHaveLength(0);
  });

  it('parses JavaScript files', async () => {
    const file = createFile(
      'src/main.js',
      'const message = "Hello";',
    );

    const result = await parser.parse(file);

    expect(result.language).toBe('JAVASCRIPT');

    expect(result.diagnostics).toHaveLength(0);
  });

  it('parses JSX files', async () => {
    const file = createFile(
      'src/App.jsx',
      'function App() { return <h1>Hello</h1>; }',
    );

    const result = await parser.parse(file);

    expect(result.language).toBe('JAVASCRIPT');

    expect(result.diagnostics).toHaveLength(0);
  });

  it('parses TSX files', async () => {
    const file = createFile(
      'src/App.tsx',
      'const App = () => <div>Hello</div>;',
    );

    const result = await parser.parse(file);

    expect(result.language).toBe('TYPESCRIPT');

    expect(result.diagnostics).toHaveLength(0);
  });

  it('creates a file symbol', async () => {
    const file = createFile(
      'src/auth/auth.service.ts',
      'export class AuthService {}',
    );

    const result = await parser.parse(file);

    expect(result.symbols[0]).toMatchObject({
      kind: 'FILE',
      name: 'auth.service.ts',
      qualifiedName: 'src/auth/auth.service.ts',
      parentId: null,
    });
  });

  it('detects syntax errors', async () => {
    const file = createFile(
      'src/broken.ts',
      'function broken( {',
    );

    const result = await parser.parse(file);

    expect(
      result.diagnostics.some(
        (diagnostic) =>
          diagnostic.severity === 'ERROR',
      ),
    ).toBe(true);
  });

  it('handles empty files', async () => {
    const file = createFile(
      'src/empty.ts',
      '',
    );

    const result = await parser.parse(file);

    expect(result.symbols).toHaveLength(1);

    expect(result.diagnostics).toHaveLength(0);
  });

  it('traverses AST nodes', async () => {
    const file = createFile(
      'src/example.ts',
      'const x = 10;',
    );

    const result = await parser.parse(file);

    expect(
      result.symbols[0]?.metadata?.nodeCount,
    ).toBeGreaterThan(1);
  });

  it('returns correct file range', async () => {
    const file = createFile(
      'src/example.ts',
      'const x = 10;\nconst y = 20;',
    );

    const result = await parser.parse(file);

    expect(result.symbols[0]?.range.start).toEqual({
      line: 1,
      column: 1,
    });

    expect(result.symbols[0]?.range.end).toEqual({
      line: 2,
      column: 14,
    });
  });

  it('works with AnalysisService', async () => {
    const registry = new ParserRegistryService();

    registry.register(parser);

    const service = new AnalysisService(registry);

    const result = await service.analyzeFile(
      createFile('src/main.ts', 'const x = 10;'),
    );

    expect(result.status).toBe('PARSED');
  });

  it('skips unsupported languages', async () => {
    const registry = new ParserRegistryService();

    registry.register(parser);

    const service = new AnalysisService(registry);

    const result = await service.analyzeFile(
      createFile('main.py', 'print("Hello")'),
    );

    expect(result).toEqual({
      status: 'SKIPPED',
      reason: 'UNSUPPORTED_LANGUAGE',
    });
  });
});