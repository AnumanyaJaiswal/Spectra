import type { ResolutionOptions } from '../../resolution/repository-program.js';
import { Injectable } from '@nestjs/common';
import { createRequire } from 'node:module';
import { Parser, Language } from 'web-tree-sitter';
import type { CodeParser, ParserBatch } from '../../types/parser.interface.js';
import type { SourceFileInput } from '../../types/analysis.types.js';
import { SUPPORTED_EXTENSIONS } from '../../constants/analysis.constants.js';
import { extractJvm } from './extract.js';
import { resolveJvm } from './resolve.js';

type Lang = 'JAVA' | 'KOTLIN';
const grammars = new Map<Lang, Promise<Language>>();
let init: Promise<void> | undefined;
async function load(lang: Lang) {
  await (init ??= Parser.init().catch((e) => {
    init = undefined;
    throw e;
  }));
  const wasm = createRequire(import.meta.url).resolve(
    'tree-sitter-wasms/out/tree-sitter-' + lang.toLowerCase() + '.wasm',
  );
  return Language.load(wasm);
}
@Injectable()
export class JvmParser implements CodeParser {
  readonly name = 'tree-sitter-jvm';
  readonly version = '1.2.0';
  readonly languages = ['JAVA', 'KOTLIN'] as const;
  readonly extensions = [
    ...SUPPORTED_EXTENSIONS.JAVA,
    ...SUPPORTED_EXTENSIONS.KOTLIN,
  ];
  async parse(file: SourceFileInput) {
    const lang = file.path.toLowerCase().endsWith('.java') ? 'JAVA' : 'KOTLIN';
    const pending =
      grammars.get(lang) ??
      load(lang).catch((e) => {
        grammars.delete(lang);
        throw e;
      });
    grammars.set(lang, pending);
    const grammar = await pending;
    const parser = new Parser();
    try {
      parser.setLanguage(grammar);
      const tree = parser.parse(file.content);
      if (!tree) throw new Error('JVM parse interrupted');
      try {
        return extractJvm(this, file, lang, tree.rootNode);
      } finally {
        tree.delete();
      }
    } finally {
      parser.delete();
    }
  }
  resolve(batch: ParserBatch, options: ResolutionOptions = {}) {
    resolveJvm(batch.results, options.jvmModules);
  }
}
