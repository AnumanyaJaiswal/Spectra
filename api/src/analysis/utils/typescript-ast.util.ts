import * as ts from 'typescript';

import { extname } from 'node:path';

import type {
  AnalysisLanguage,
} from '../types/analysis.types.js';

type TypeScriptFamilyLanguage = Extract<
  AnalysisLanguage,
  'TYPESCRIPT' | 'JAVASCRIPT'
>;

interface ScriptConfiguration {
  scriptKind: ts.ScriptKind;
  language: TypeScriptFamilyLanguage;
}

const SCRIPT_CONFIGURATIONS = new Map<
  string,
  ScriptConfiguration
>([
  [
    '.ts',
    {
      scriptKind: ts.ScriptKind.TS,
      language: 'TYPESCRIPT',
    },
  ],

  [
    '.tsx',
    {
      scriptKind: ts.ScriptKind.TSX,
      language: 'TYPESCRIPT',
    },
  ],

  [
    '.mts',
    {
      scriptKind: ts.ScriptKind.TS,
      language: 'TYPESCRIPT',
    },
  ],

  [
    '.cts',
    {
      scriptKind: ts.ScriptKind.TS,
      language: 'TYPESCRIPT',
    },
  ],

  [
    '.js',
    {
      scriptKind: ts.ScriptKind.JS,
      language: 'JAVASCRIPT',
    },
  ],

  [
    '.jsx',
    {
      scriptKind: ts.ScriptKind.JSX,
      language: 'JAVASCRIPT',
    },
  ],

  [
    '.mjs',
    {
      scriptKind: ts.ScriptKind.JS,
      language: 'JAVASCRIPT',
    },
  ],

  [
    '.cjs',
    {
      scriptKind: ts.ScriptKind.JS,
      language: 'JAVASCRIPT',
    },
  ],
]);

export function getScriptConfiguration(
  filePath: string,
): ScriptConfiguration {
  const extension = extname(filePath).toLowerCase();

  const configuration =
    SCRIPT_CONFIGURATIONS.get(extension);

  if (!configuration) {
    throw new Error(
      `Unsupported JavaScript/TypeScript extension: ${extension}`,
    );
  }

  return configuration;
}

export function createTypeScriptAst(
  filePath: string,
  content: string,
): ts.SourceFile {
  const configuration =
    getScriptConfiguration(filePath);

  return ts.createSourceFile(
    filePath,
    content,
    ts.ScriptTarget.Latest,
    true,
    configuration.scriptKind,
  );
}

export function getTypeScriptLanguage(
  filePath: string,
): TypeScriptFamilyLanguage {
  return getScriptConfiguration(filePath).language;
}