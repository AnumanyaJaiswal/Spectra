import { Injectable } from '@nestjs/common';
import { createRequire } from 'node:module';
import { Language, Parser } from 'web-tree-sitter';
import type { CodeParser, ParserBatch } from '../../types/parser.interface.js';
import type { SourceFileInput } from '../../types/analysis.types.js';
import { SUPPORTED_EXTENSIONS } from '../../constants/analysis.constants.js';
import { extractGo } from './extract.js';
import type { ResolutionOptions } from '../../resolution/repository-program.js';
import { resolveGo } from './resolve.js';

let grammar: Promise<Language> | undefined;
async function load() {
  await Parser.init();
  const wasm = createRequire(import.meta.url).resolve(
    'tree-sitter-wasms/out/tree-sitter-go.wasm',
  );
  return Language.load(wasm);
}

@Injectable()
export class GoParser implements CodeParser {
  readonly name = 'tree-sitter-go';
  readonly version = '1.0.0';
  readonly languages = ['GO'] as const;
  readonly extensions = SUPPORTED_EXTENSIONS.GO;
  async parse(file: SourceFileInput) {
    const language = await (grammar ??= load().catch((error) => {
      grammar = undefined;
      throw error;
    }));
    const parser = new Parser();
    try {
      parser.setLanguage(language);
      const tree = parser.parse(file.content);
      if (!tree) throw new Error('Go parse interrupted');
      try {
        return extractGo(this, file, tree.rootNode);
      } finally {
        tree.delete();
      }
    } finally {
      parser.delete();
    }
  }
  resolve(batch: ParserBatch, options: ResolutionOptions = {}) {
    resolveGo(batch.results, options.goModules);
  }
}
