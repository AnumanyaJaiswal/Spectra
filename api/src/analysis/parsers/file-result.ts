// Common analysis result banana aur validate karna

import { randomUUID } from 'node:crypto';
import type {
  AnalysisLanguage,
  ExtractedSymbol,
  FileAnalysisResult,
  SourceFileInput,
  SourceRange,
} from '../types/analysis.types.js';
import type { CodeParser } from '../types/parser.interface.js';

// All parsers use one-based lines and UTF-16 columns, with an exclusive end.
export function createFileResult(
  parser: CodeParser,
  file: SourceFileInput,
  language: AnalysisLanguage,
  range: SourceRange,
) {
  const root: ExtractedSymbol = {
    id: randomUUID(),
    fileId: file.fileId,
    parentId: null,
    name: file.path.split('/').at(-1) ?? file.path,
    qualifiedName: file.path,
    kind: 'FILE',
    range,
    parameters: [],
    returnType: null,
    isExported: false,
    isAsync: false,
    isStatic: false,
    decorators: [],
  };
  const result: FileAnalysisResult = {
    fileId: file.fileId,
    analysisId: file.analysisId,
    path: file.path,
    language,
    parser: parser.name,
    parserVersion: parser.version,
    symbols: [root],
    imports: [],
    exports: [],
    calls: [],
    relationships: [],
    diagnostics: [],
  };
  return { root, result };
}

export function validateFileResult(
  parser: CodeParser,
  file: SourceFileInput,
  result: FileAnalysisResult,
) {
  if (
    result.fileId !== file.fileId ||
    result.analysisId !== file.analysisId ||
    result.path !== file.path ||
    result.parser !== parser.name ||
    result.parserVersion !== parser.version ||
    !parser.languages.includes(result.language)
  )
    throw new Error('Parser result does not match input: ' + file.path);
  const root = result.symbols[0];
  if (
    !root ||
    root.kind !== 'FILE' ||
    root.parentId !== null ||
    root.qualifiedName !== file.path ||
    result.symbols.some(
      (s, i) => s.fileId !== file.fileId || (i > 0 && s.kind === 'FILE'),
    )
  )
    throw new Error('Invalid file symbol ownership: ' + file.path);
}