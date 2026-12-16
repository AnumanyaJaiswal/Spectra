import { Injectable } from '@nestjs/common';
import { createRequire } from 'node:module';
import { Language, Parser } from 'web-tree-sitter';
import type { CodeParser, ParserBatch } from '../../types/parser.interface.js';
import type { SourceFileInput } from '../../types/analysis.types.js';
import { SUPPORTED_EXTENSIONS } from '../../constants/analysis.constants.js';
import { extractPython } from './extract.js';
import type { ResolutionOptions } from '../../resolution/repository-program.js';
import { resolvePython } from './resolve.js';

let grammar: Promise<Language> | undefined;
async function load() {
  await Parser.init();
  const wasm = createRequire(import.meta.url).resolve(
    'tree-sitter-python/tree-sitter-python.wasm',
  );
  return Language.load(wasm);
}

@Injectable()
export class PythonParser implements CodeParser {
  readonly name = 'tree-sitter-python';
  readonly version = '1.1.0';
  readonly languages = ['PYTHON'] as const;
  readonly extensions = SUPPORTED_EXTENSIONS.PYTHON;
  async parse(file: SourceFileInput) {
    const language = await (grammar ??= load().catch((error) => {
      grammar = undefined;
      throw error;
    }));
    const parser = new Parser();
    try {
      parser.setLanguage(language);
      const tree = parser.parse(file.content);
      if (!tree) throw new Error('Python parse interrupted');
      try {
        return extractPython(this, file, tree.rootNode);
      } finally {
        tree.delete();
      }
    } finally {
      parser.delete();
    }
  }
  resolve(batch: ParserBatch, options: ResolutionOptions = {}) {
    resolvePython(batch.results, options.pythonPackages);
  }
}
