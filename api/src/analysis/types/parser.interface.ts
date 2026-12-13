// Parser is code ko analyse karne ke liye ek structured representation banayega, jise AST (Abstract Syntax Tree) kehte hain.

import type {
  AnalysisLanguage,
  FileAnalysisResult,
  SourceFileInput,
} from './analysis.types.js';

export interface CodeParser {
  readonly name: string;

  readonly version: string;

  readonly languages: readonly AnalysisLanguage[];

  readonly extensions: readonly string[];

  parse(
    file: SourceFileInput,
  ): Promise<FileAnalysisResult>;
}