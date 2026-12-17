// analyzeRepository se resolver ko mili files ka in-memory TypeScript project banata hai. Compiler ko batata hai ki kaunsi file kahan available hai.

import { declaredExternal, type PackageScopes } from './import-policy.js';
import * as ts from 'typescript';
import { posix } from 'node:path';
import type { SourceFileInput } from '../types/analysis.types.js';
import { getScriptConfiguration } from '../utils/typescript-ast.util.js';

export interface ResolutionOptions {
  crates?: import('../parsers/rust/cargo.js').Crates;
  goModules?: import('../parsers/go/modules.js').GoModules;
  pythonPackages?: Map<string, Set<string>>;
  jvmModules?: Map<string, Set<string>>;
  // Paths use the repository root as their base.
  packageScopes?: PackageScopes;
  paths?: Record<string, string[]>;
  // Explicit package names, e.g. ['react', '@nestjs/common'].
  externalPackages?: readonly string[];
}

export function repositoryPath(path: string) {
  const name = path.replaceAll('\\', '/');
  const clean = posix.normalize(name);
  if (
    !name ||
    name.includes('\0') ||
    clean === '.' ||
    clean === '..' ||
    clean.startsWith('../') ||
    clean.startsWith('/') ||
    /^[A-Za-z]:/.test(clean) ||
    clean.endsWith('/')
  )
    throw new Error('Invalid repository path: ' + path);
  return clean;
}

export function repositoryProgram(
  files: readonly SourceFileInput[],
  config: ResolutionOptions,
) {
  const root = '/repo';
  const contents = new Map<string, string>();
  const sources = new Map<string, ts.SourceFile>();
  for (const f of files) {
    const name = root + '/' + repositoryPath(f.path);
    contents.set(name, f.content);
  }
  const options: ts.CompilerOptions = {
    target: ts.ScriptTarget.Latest,
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    jsx: ts.JsxEmit.Preserve,
    moduleDetection: ts.ModuleDetectionKind.Force,
    noEmit: true,
    noLib: true,
    types: [],
    allowJs: true,
    experimentalDecorators: true,
    paths: Object.fromEntries(
      Object.entries(config.paths ?? {}).map(([key, values]) => [
        key,
        values.map((v) => root + '/' + repositoryPath(v)),
      ]),
    ),
  };
  // The compiler sees only this batch. Never fall back to the server filesystem.
  const host: ts.CompilerHost = {
    getSourceFile(name, languageVersion) {
      const content = contents.get(name);
      if (content === undefined) return undefined;
      // Use the compiler-supplied options so moduleDetection also applies to scripts.
      const sf = ts.createSourceFile(
        name,
        content,
        languageVersion,
        true,
        getScriptConfiguration(name).scriptKind,
      );
      sources.set(name, sf);
      return sf;
    },
    fileExists: (name) => contents.has(name),
    readFile: (name) => contents.get(name),
    getCurrentDirectory: () => root,
    getDefaultLibFileName: () => 'lib.d.ts',
    writeFile: () => {},
    getDirectories: () => [],
    getCanonicalFileName: (name) => name,
    useCaseSensitiveFileNames: () => true,
    getNewLine: () => '\n',
  };
  const program = ts.createProgram({
    rootNames: [...contents.keys()],
    options,
    host,
  });
  const checker = program.getTypeChecker();
  const cache = ts.createModuleResolutionCache(root, (n) => n, options);
  const packages = new Set(config.externalPackages);
  function lookup(spec: string, from: string) {
    const resolved = ts.resolveModuleName(
      spec,
      from,
      options,
      host,
      cache,
    ).resolvedModule;
    const file = resolved && sources.get(resolved.resolvedFileName);
    const pkg = spec
      .split('/')
      .slice(0, spec.startsWith('@') ? 2 : 1)
      .join('/');
    const external =
      !file &&
      (packages.has(pkg) ||
        declaredExternal(
          spec,
          from.slice(root.length + 1),
          config.packageScopes,
        ));
    return { file, external };
  }
  return { sources, checker, lookup, root };
}
