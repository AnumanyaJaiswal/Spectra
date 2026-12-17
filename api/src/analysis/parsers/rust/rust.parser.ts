import { rustRecovery } from './recovery.js';
import { Injectable } from '@nestjs/common';
import { createRequire } from 'node:module';
import { Language, Parser } from 'web-tree-sitter';
import type { CodeParser, ParserBatch } from '../../types/parser.interface.js';
import type { SourceFileInput } from '../../types/analysis.types.js';
import { SUPPORTED_EXTENSIONS } from '../../constants/analysis.constants.js';
import { extractRust } from './extract.js';
import type { ResolutionOptions } from '../../resolution/repository-program.js';
import { resolveRust } from './resolve.js';

let grammar: Promise<Language> | undefined;
async function load() {
  await Parser.init();
  const wasm = createRequire(import.meta.url).resolve(
    'tree-sitter-rust/tree-sitter-rust.wasm',
  );
  return Language.load(wasm);
}

@Injectable()
export class RustParser implements CodeParser {
  readonly name = 'tree-sitter-rust';
  readonly version = '1.1.0';
  readonly languages = ['RUST'] as const;
  readonly extensions = SUPPORTED_EXTENSIONS.RUST;
  async parse(file: SourceFileInput) {
    const language = await (grammar ??= load().catch((error) => {
      grammar = undefined;
      throw error;
    }));
    const parser = new Parser();
    try {
      parser.setLanguage(language);
      const tree = parser.parse(file.content);
      if (!tree) throw new Error('Rust parse interrupted');
      try {
        if (!tree.rootNode.hasError)
          return extractRust(this, file, tree.rootNode);
        const { first, candidate } = rustRecovery(tree.rootNode, file.content);
        const point = (first ?? tree.rootNode).startPosition;
        if (candidate) {
          const retry = parser.parse(candidate);
          try {
            if (retry && !retry.rootNode.hasError) {
              const result = extractRust(this, file, retry.rootNode);
              result.diagnostics.push({
                severity: 'INFO',
                message: 'Recovered Rust grammar limitation',
                line: point.row + 1,
                column: point.column + 1,
              });
              return result;
            }
          } finally {
            retry?.delete();
          }
        }
        const result = extractRust(this, file, tree.rootNode);
        result.diagnostics.push({
          severity: 'ERROR',
          message: first?.isMissing
            ? 'Missing Rust token ' + first.type
            : 'Incomplete Rust syntax',
          line: point.row + 1,
          column: point.column + 1,
        });
        return result;
      } finally {
        tree.delete();
      }
    } finally {
      parser.delete();
    }
  }
  resolve(batch: ParserBatch, options: ResolutionOptions = {}) {
    resolveRust(batch.results, options.crates);
  }
}
