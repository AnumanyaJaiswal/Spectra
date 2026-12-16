// C/C++ grammar load karke file parse karta hai, phir extraction aur resolution chalata hai

import { normalize, statementMacros } from './normalize.js';
import { Injectable } from '@nestjs/common';
import { createRequire } from 'node:module';
import { Parser, Language } from 'web-tree-sitter';
import type { CodeParser, ParserBatch } from '../../types/parser.interface.js';
import type { SourceFileInput } from '../../types/analysis.types.js';
import { SUPPORTED_EXTENSIONS } from '../../constants/analysis.constants.js';
import { extractNative } from './extract.js';
import { resolveNative } from './resolve.js';

type Lang = 'C' | 'CPP';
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
export class NativeParser implements CodeParser {
  readonly name = 'tree-sitter-native';
  readonly version = '1.0.1';
  readonly languages = ['C', 'CPP'] as const;
  readonly extensions = [
    ...SUPPORTED_EXTENSIONS.C,
    ...SUPPORTED_EXTENSIONS.CPP,
  ];
  async parse(file: SourceFileInput, text = file.content) {
    const lang = languageFor(file);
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
      // Ignore visibility markers between class/struct and its name. Preserve offsets.
      const source =
        lang === 'CPP'
          ? text.replace(
              /^(\s*(?:class|struct)[ \t]+)([A-Z_][A-Z0-9_]*_(?:LIB|API|EXPORT|PUBLIC))(?=[ \t]+[a-zA-Z_]\w*)/gm,
              (_m, head: string, marker: string) =>
                head + ' '.repeat(marker.length),
            )
          : text;
      const tree = parser.parse(source);
      if (!tree) throw new Error('C/C++ parse interrupted');
      try {
        return extractNative(this, file, lang, tree.rootNode);
      } finally {
        tree.delete();
      }
    } finally {
      parser.delete();
    }
  }
  async resolve(batch: ParserBatch) {
    // Retry only files with syntax errors, once the included macros are known.
    const files = new Map(batch.results.map((f) => [f.path, f]));
    for (const input of batch.inputs) {
      const result = files.get(input.path)!;
      if (
        !result.diagnostics.some(
          (d) => d.severity === 'ERROR' && d.line !== undefined,
        )
      )
        continue;
      const content = normalize(input.content, statementMacros(result, files));
      if (content === input.content) continue;
      const retry = await this.parse(input, content);
      if (retry.diagnostics.some((d) => d.severity === 'ERROR')) continue;
      retry.diagnostics.push({
        severity: 'INFO',
        message: 'Parsed after C/C++ macro or directive normalization',
      });
      Object.assign(result, retry);
    }
    resolveNative(batch.results);
  }
}
function languageFor(file: SourceFileInput): Lang {
  if (file.path.endsWith('.C') || file.path.endsWith('.H')) return 'CPP';
  if (/\.c$/i.test(file.path)) return 'C';
  if (
    /\.h$/i.test(file.path) &&
    !/\b(class|namespace|template|constexpr|noexcept|public|private|protected|virtual|using)\b|::|extern\s+"C"/.test(
      file.content.replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, ''),
    )
  )
    return 'C';
  return 'CPP';
}
