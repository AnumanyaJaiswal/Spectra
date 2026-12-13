import { describe, expect, it } from 'vitest';

import { ParserRegistryService } from '../parsers/parser-registry.service.js';

import type { CodeParser } from '../types/parser.interface.js';

function createMockParser(): CodeParser {
  return {
    name: 'mock-typescript',

    version: '1.0.0',

    languages: ['TYPESCRIPT', 'JAVASCRIPT'],

    extensions: ['.ts', '.tsx', '.js', '.jsx'],

    async parse(file) {
      return {
        fileId: file.fileId,
        analysisId: file.analysisId,
        path: file.path,
        language: 'TYPESCRIPT',
        parser: 'mock-typescript',
        parserVersion: '1.0.0',
        symbols: [],
        imports: [],
        exports: [],
        calls: [],
        relationships: [],
        diagnostics: [],
      };
    },
  };
}

describe('ParserRegistryService', () => {
  it('registers a parser', () => {
    const registry = new ParserRegistryService();

    registry.register(createMockParser());

    expect(registry.supports('main.ts')).toBe(true);
  });

  it('finds a parser using the file extension', () => {
    const registry = new ParserRegistryService();

    const parser = createMockParser();

    registry.register(parser);

    expect(
      registry.getParser('src/auth/auth.service.ts'),
    ).toBe(parser);
  });

  it('returns null for unsupported files', () => {
    const registry = new ParserRegistryService();

    registry.register(createMockParser());

    expect(registry.getParser('main.py')).toBeNull();
  });

  it('handles uppercase extensions', () => {
    const registry = new ParserRegistryService();

    registry.register(createMockParser());

    expect(registry.supports('APP.TS')).toBe(true);
  });

  it('rejects duplicate parser registration', () => {
    const registry = new ParserRegistryService();

    registry.register(createMockParser());

    expect(() => {
      registry.register(createMockParser());
    }).toThrow();
  });

  it('returns the supported extensions', () => {
    const registry = new ParserRegistryService();

    registry.register(createMockParser());

    expect(registry.getSupportedExtensions()).toEqual([
      '.js',
      '.jsx',
      '.ts',
      '.tsx',
    ]);
  });

  it('does not register partial extensions after failure', () => {
    const registry = new ParserRegistryService();

    registry.register(createMockParser());

    const conflictingParser: CodeParser = {
      ...createMockParser(),
      name: 'conflicting-parser',
      extensions: ['.py', '.ts'],
    };

    expect(() => {
      registry.register(conflictingParser);
    }).toThrow();

    expect(registry.supports('main.py')).toBe(false);
  });
});