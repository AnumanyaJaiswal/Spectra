import { posix } from 'node:path';
import type { FileAnalysisResult as Result } from '../../types/analysis.types.js';

// Never execute a preprocessor. Only use declarations in this file or its direct headers.
export function statementMacros(file: Result, files: Map<string, Result>) {
  const names = new Map<string, boolean>();
  const sources = new Set([file]);
  for (const i of file.imports) {
    if (i.isDynamic) continue;
    const included =
      files.get(posix.join(posix.dirname(file.path), i.moduleSpecifier)) ??
      files.get(i.moduleSpecifier);
    if (included) sources.add(included);
  }
  for (const src of sources)
    for (const s of src.symbols)
      if (s.metadata?.macro) {
        names.set(
          s.name,
          names.get(s.name) !== false &&
            s.metadata.terminatesStatement === true,
        );
      }
  return new Set([...names].filter(([, ok]) => ok).map(([name]) => name));
}
// A do/while macro ending in its own semicolon can legally stand alone.
// Scan balanced parentheses, skipping quoted strings and comments.
function statements(source: string, names: Set<string>) {
  if (!names.size) return source;
  const tokens =
    /\/\*[\s\S]*?\*\/|\/\/[^\n]*|"(?:\\[\s\S]|[^"\\])*"|'(?:\\[\s\S]|[^'\\])*'|[A-Za-z_]\w*|[()]/g;
  let depth = 0,
    start = 0,
    output = '';
  for (const m of source.matchAll(tokens)) {
    const t = m[0],
      i = m.index!;
    if (!depth) {
      if (
        names.has(t) &&
        /^[ \t]*$/.test(source.slice(source.lastIndexOf('\n', i - 1) + 1, i)) &&
        /^[ \t]*\(/.test(source.slice(i + t.length))
      )
        depth = -1;
    } else if (t === '(') depth = depth < 0 ? 1 : depth + 1;
    else if (
      t === ')' &&
      depth > 0 &&
      --depth === 0 &&
      /^[ \t]*(?:\/\/[^\n]*)?(?:\r?\n|$)/.test(source.slice(i + 1))
    ) {
      output += source.slice(start, i + 1) + ';';
      start = i + 1;
    }
  }
  return output + source.slice(start);
}
const blank = (s: string) => s.replace(/[^\r\n]/g, ' ');
// Retry only on syntax diagnostics. Keep the original line numbering.
export function normalize(source: string, macros: Set<string>) {
  const qualifiers = new Set<string>();
  for (const m of source.matchAll(
    /^[ \t]*#\s*define[ \t]+(\w+)[ \t]+(?:(?:inline|static)[ \t]+)?(?:constexpr|const)[ \t]*\r?$/gm,
  ))
    qualifiers.add(m[1]);
  const text = source
    .replace(/\\\r\n/g, ' \\\n')
    .replace(/^[ \t]*#[ \t]*(?=\/\/)/gm, blank)
    .replace(/(__has_cpp_attribute\(\w+)(::)(\w+\))/g, '$1__$3')
    .replace(
      /^([ \t]*)(\w+)(?=[ \t]+(?:unsigned |signed )?(?:int|long|char|bool|float|double)\b)/gm,
      (m, indent: string, id: string) =>
        qualifiers.has(id) && id.length >= 5
          ? indent + 'const'.padEnd(id.length)
          : m,
    )
    .replace(
      /(\bva_arg\s*\(\s*\w+\s*,\s*)((?:(?:unsigned|signed|long|short|const)\s+)*(?:char|int|long|double|float|short|void|\w+_t)\s*\**)(?=\s*\))/g,
      (_m, a: string, b: string) => a + b.replace(/[^\r\n]/g, 'T'),
    )
    // Optional strings inside a single concatenated literal.
    .replace(
      /("[ \t]*\r?\n)([ \t]*#if(?:def|ndef)?[ \t]+[^\n]+\n)((?:[ \t]*"[^\n]*"[ \t]*\r?\n)+)([ \t]*#endif[ \t]*\r?$)/gm,
      (_m, a: string, b: string, c: string, d: string) =>
        a + blank(b) + c + blank(d),
    )
    // A conditional string initializer. Retain the width of both literal alternatives.
    .replace(
      /(=[ \t]*\r?\n)([ \t]*#if(?:def|ndef)?[ \t]+[^\n]+\n)([ \t]*"[^"\n]*");([ \t]*\r?\n[ \t]*#else[ \t]*\r?\n)([ \t]*"[^"\n]*";[ \t]*\r?\n)([ \t]*#endif[ \t]*\r?$)/gm,
      (_m, a: string, b: string, c: string, d: string, e: string, f: string) =>
        a + blank(b) + c + ' ' + blank(d) + e + blank(f),
    )
    .replace(
      /(\bchar[ \t]*\*[ \t]*\w+)\(("(?:[^"\\\n]|\\.)*")\)(?=;)/g,
      '$1=$2 ',
    );
  return statements(text, macros);
}
