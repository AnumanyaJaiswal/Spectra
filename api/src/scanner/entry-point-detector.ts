// Entry-point-detector.ts teen sawaalon ka jawaab dhoondhta hai. Is package ka code kahaan se start hota hai? Kaunsa framework use hota dikhta hai? Aur kaunsi files important hain?

import { posix } from 'node:path';
import { classify, primaryLanguage } from './file-classifier.js';
import { rules } from './framework-catalog.js';
import { manifestKinds, readManifest } from './manifest-detector.js';

type Finding = { path: string; reason: string };
type Read = (path: string) => Promise<string | null>;

export async function inspectPackage(
  root: string,
  paths: string[],
  read: Read,
) {
  const files = new Set(paths);
  const at = (name: string) => posix.join(root, name);
  const warnings: string[] = [];
  const manifestPaths = [...manifestKinds.keys()].map(at).filter(path => files.has(path));
  const dependencies: ReturnType<typeof readManifest>['dependencies'] = [];
  const frameworks: { name: string; status: string; evidence: string[] }[] = [];
  let main: string | null = null;
  for (const path of manifestPaths) {
    const name = posix.basename(path);
    const text = await read(path);
    if (text === null) { warnings.push('Unreadable manifest: ' + path); continue; }
    try {
      const parsed = readManifest(name, text);
      if (parsed.main) main = parsed.main;
      dependencies.push(...parsed.dependencies);
      for (const rule of rules) {
        if (rule.ecosystem !== manifestKinds.get(name)) continue;
        if (!parsed.dependencies.some(dep => rule.dependency.test(dep.name))) continue;
        const existing = frameworks.find(f => f.name === rule.name);
        if (existing) existing.evidence.push(path);
        else frameworks.push({ name: rule.name, status: 'declared', evidence: [path] });
      }
    } catch {
      warnings.push('Invalid ' + name + ': ' + path);
    }
  }

  const candidates = new Set<string>();
  const entryPoints: Finding[] = [];
  const importantSourceFiles: Finding[] = [];
  function add(list: Finding[], path: string, reason: string) {
    if (files.has(path) && !list.some((f) => f.path === path))
      list.push({ path, reason });
  }
  if (main) {
    const target = at(main);
    if (files.has(target)) {
      add(entryPoints, target, 'package.json main (package entry)');
      candidates.add(target);
    }
  }
  const htmlPath = at('index.html');
  if (files.has(htmlPath)) {
    const html = ((await read(htmlPath)) ?? '').replace(/<!--[\s\S]*?-->/g, '');
    for (const [tag] of html.matchAll(/<script\b[^>]*>/gi)) {
      if (!/\stype\s*=\s*["']module["']/i.test(tag)) continue;
      const src = tag.match(
        /\ssrc\s*=\s*["']([^"'?#]+)(?:[?#][^"']*)?["']/i,
      )?.[1];
      if (!src || /^(?:\/\/|[a-z]+:)/i.test(src)) continue;
      const path = at(src.replace(/^\/+/, ''));
      if (files.has(path)) {
        add(entryPoints, path, 'Module script in ' + htmlPath);
        candidates.add(path);
      }
    }
  }
  for (const dir of ['', 'src']) {
    for (const stem of ['main', 'index', 'server', 'app']) {
      for (const ext of [
        'ts',
        'tsx',
        'js',
        'jsx',
        'mjs',
        'cjs',
        'mts',
        'cts',
      ]) {
        const path = at(posix.join(dir, stem + '.' + ext));
        if (files.has(path)) candidates.add(path);
      }
    }
  }

  const activeRules = rules.filter(rule => frameworks.some(f => f.name === rule.name));
  // Limit extra remote reads per package. Explicit and conventional JS entries stay eligible.
  const extra = paths.filter(path => !candidates.has(path) && !classify(path).test &&
    activeRules.some(rule => rule.sourcePath.test(path) &&
      (rule.ecosystem !== 'node' || /\.config\.[^/]+$/.test(path))));
  const preferred = (path: string) =>
    /(?:^|\/)(?:main|app|manage|application|bootstrap|kernel|.*application)\.[^/]+$/i.test(path);
  extra.sort((a, b) => Number(preferred(b)) - Number(preferred(a)) || a.localeCompare(b));
  if (extra.length > 64) warnings.push('Source evidence limited to 64 additional files');
  for (const path of extra.slice(0, 64)) candidates.add(path);

  for (const path of candidates) {
    if (!activeRules.some(rule => rule.sourcePath.test(path))) continue;
    const source = await read(path);
    if (source === null) continue;
    const code = source
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/^\s*\/\/.*$/gm, '');
    for (const framework of frameworks) {
      const rule = rules.find((r) => r.name === framework.name)!;
      if (!rule.sourcePath.test(path) || !rule.signals.every(signal => signal.test(code))) continue;
      framework.status = 'source-supported';
      framework.evidence.push(path);
      add(importantSourceFiles, path, rule.name + ' source evidence');
      if (
        rule.name === 'NestJS' ||
        (rule.name === 'Express' && /\.listen\s*\(/.test(code))
      ) {
        add(entryPoints, path, rule.name + ' bootstrap candidate');
      }
      if (rule.ecosystem !== 'node') continue;
      // TypeScript ESM source often imports "./app.module.js" from a .ts file.
      for (const [, specifier] of code.matchAll(/from\s*['"](\.[^'"]+)['"]/g)) {
        const base = posix.join(posix.dirname(path), specifier);
        for (const target of [
          base,
          base.replace(/\.js$/, '.ts'),
          base + '.ts',
          base + '.tsx',
          base + '.jsx',
          base + '.js',
        ]) {
          if (files.has(target) && classify(target).language) {
            add(importantSourceFiles, target, 'Direct import from ' + path);
            break;
          }
        }
      }
    }
  }
  for (const e of entryPoints) add(importantSourceFiles, e.path, e.reason);

  const databases: { provider: string; evidence: string }[] = [];
  for (const path of paths.filter((p) => p.endsWith('.prisma'))) {
    const text = ((await read(path)) ?? '').replace(/\/\/[^\n]*/g, '');
    for (const [, block] of text.matchAll(
      /\bdatasource\s+\w+\s*\{([^}]*)\}/g,
    )) {
      const provider = block.match(/\bprovider\s*=\s*"([^"]+)"/)?.[1];
      if (provider) databases.push({ provider, evidence: path });
    }
  }
  return {
    root,
    manifestPath: manifestPaths[0] ?? null,
    manifestPaths,
    language: primaryLanguage(paths),
    frameworks,
    databases,
    entryPoints,
    dependencies,
    importantSourceFiles,
    warnings,
  };
}