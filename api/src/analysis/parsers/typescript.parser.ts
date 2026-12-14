// Ye hamara actual JavaScript/TypeScript parser hai. AnalysisService isko call karegi. Ye source code ko AST mein convert karega, tree traverse karega, syntax errors identify karega aur common FileAnalysisResult return karega.

import { Injectable } from '@nestjs/common';

import { randomUUID } from 'node:crypto';

import * as ts from 'typescript';

import {
  SUPPORTED_EXTENSIONS,
} from '../constants/analysis.constants.js';

import type {
  AnalysisDiagnostic,
  ExtractedSymbol,
  FileAnalysisResult,
  SourceFileInput,
} from '../types/analysis.types.js';

import type {
  CodeParser,
} from '../types/parser.interface.js';

import {
  createTypeScriptAst,
  getTypeScriptLanguage,
} from '../utils/typescript-ast.util.js';

import {
  getFileRange,
  getSourcePosition,
} from '../utils/source-location.util.js';

@Injectable()
export class TypeScriptParser implements CodeParser {
  readonly name = 'typescript-compiler';

  readonly version = '1.0.0';

  readonly languages = [
    'TYPESCRIPT',
    'JAVASCRIPT',
  ] as const;

  readonly extensions = [
    ...SUPPORTED_EXTENSIONS.TYPESCRIPT,
    ...SUPPORTED_EXTENSIONS.JAVASCRIPT,
  ] as const;

  async parse(
    file: SourceFileInput,
  ): Promise<FileAnalysisResult> {
    const sourceFile = createTypeScriptAst(
      file.path,
      file.content,
    );

    const language = getTypeScriptLanguage(file.path);

    const fileSymbol = this.createFileSymbol(
      file,
      sourceFile,
    );

    const result: FileAnalysisResult = {
      fileId: file.fileId,

      analysisId: file.analysisId,

      path: file.path,

      language,

      parser: this.name,

      parserVersion: this.version,

      symbols: [fileSymbol],

      imports: [],

      exports: [],

      calls: [],

      relationships: [],

      diagnostics: this.extractDiagnostics(sourceFile),
    };

    const nodeCount = this.traverseAst(sourceFile);

    fileSymbol.metadata = {
      nodeCount,
      statementCount: sourceFile.statements.length,
      hasSyntaxErrors: result.diagnostics.some(
        (diagnostic) => diagnostic.severity === 'ERROR',
      ),
    };

    return result;
  }

  private createFileSymbol(
    file: SourceFileInput,
    sourceFile: ts.SourceFile,
  ): ExtractedSymbol {
    const fileName =
      file.path.split('/').at(-1) ?? file.path;

    return {
      id: randomUUID(),

      fileId: file.fileId,

      parentId: null,

      name: fileName,

      qualifiedName: file.path,

      kind: 'FILE',

      range: getFileRange(sourceFile),

      parameters: [],

      returnType: null,

      isExported: false,

      isAsync: false,

      isStatic: false,

      decorators: [],
    };
  }

  private traverseAst(
    sourceFile: ts.SourceFile,
  ): number {
    let nodeCount = 0;

    const stack: ts.Node[] = [sourceFile];

    while (stack.length > 0) {
      const node = stack.pop();

      if (!node) {
        continue;
      }

      nodeCount++;

      const children: ts.Node[] = [];

      ts.forEachChild(node, (child) => {
        children.push(child);
      });

      for (let i = children.length - 1; i >= 0; i--) {
        const child = children[i];

        if (child) {
          stack.push(child);
        }
      }
    }

    return nodeCount;
  }

  private extractDiagnostics(
    sourceFile: ts.SourceFile,
  ): AnalysisDiagnostic[] {
    const options: ts.CompilerOptions = {
      target: ts.ScriptTarget.Latest,

      allowJs: true,

      jsx: ts.JsxEmit.Preserve,

      noEmit: true,

      noLib: true,

      noResolve: true,

      types: [],
    };

    const host: ts.CompilerHost = {
      getSourceFile: (fileName) =>
        fileName === sourceFile.fileName
          ? sourceFile
          : undefined,

      getDefaultLibFileName: () => 'lib.d.ts',

      writeFile: () => {},

      getCurrentDirectory: () => '/',

      getDirectories: () => [],

      fileExists: (fileName) =>
        fileName === sourceFile.fileName,

      readFile: (fileName) =>
        fileName === sourceFile.fileName
          ? sourceFile.text
          : undefined,

      getCanonicalFileName: (fileName) => fileName,

      useCaseSensitiveFileNames: () => true,

      getNewLine: () => '\n',
    };

    const program = ts.createProgram({
      rootNames: [sourceFile.fileName],
      options,
      host,
    });

    return program
      .getSyntacticDiagnostics(sourceFile)
      .map((diagnostic): AnalysisDiagnostic => {
        const position =
          diagnostic.start !== undefined
            ? getSourcePosition(
                sourceFile,
                diagnostic.start,
              )
            : undefined;

        return {
          severity:
            diagnostic.category ===
            ts.DiagnosticCategory.Error
              ? 'ERROR'
              : diagnostic.category ===
                  ts.DiagnosticCategory.Warning
                ? 'WARNING'
                : 'INFO',

          message: ts.flattenDiagnosticMessageText(
            diagnostic.messageText,
            '\n',
          ),

          ...(position && {
            line: position.line,
            column: position.column,
          }),
        };
      });
  }
}