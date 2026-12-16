// Parser is code ko analyse karne ke liye ek structured representation banayega, jise AST (Abstract Syntax Tree) kehte hain.

import type {
  AnalysisLanguage,
  FileAnalysisResult,
  SourceFileInput,
} from './analysis.types.js';

import type { ResolutionOptions } from '../resolution/repository-program.js';

export interface ParserBatch {
  inputs: SourceFileInput[];
  results: FileAnalysisResult[];
}

export interface CodeParser {
  readonly name: string;

  readonly version: string;

  readonly languages: readonly AnalysisLanguage[];

  readonly extensions: readonly string[];

  // Enrich this parser's results in place after all files have been parsed.
  resolve?(
    batch: ParserBatch,
    options: ResolutionOptions,
  ): void | Promise<void>;

  parse(file: SourceFileInput): Promise<FileAnalysisResult>;
}