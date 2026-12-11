// Manifest-detector.ts ka kaam hai package.json padhkar pata lagana ki project kaun se packages use karta hai aur usne apni entry file kya declare ki hai.

import { parse as parseToml } from 'smol-toml';
import { XMLParser, XMLValidator } from 'fast-xml-parser';
export function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function parseManifest(text: string) {
  const data: unknown = JSON.parse(text.replace(/^\uFEFF/, ''));
  if (!isObject(data)) throw new Error('Expected a JSON object');

  const dependencies: { name: string; version: string; scope: string }[] = [];
  for (const scope of [
    'dependencies',
    'devDependencies',
    'peerDependencies',
    'optionalDependencies',
  ]) {
    const group = data[scope];
    if (!isObject(group)) continue;
    for (const [name, version] of Object.entries(group)) {
      if (typeof version === 'string')
        dependencies.push({ name, version, scope });
    }
  }
  return {
    dependencies,
    main: typeof data.main === 'string' ? data.main : null,
  };
}

import type { Ecosystem } from './framework-catalog.js';

export const manifestKinds = new Map<string, Ecosystem>([
  ['package.json', 'node'], ['pom.xml', 'jvm'], ['build.gradle', 'jvm'],
  ['build.gradle.kts', 'jvm'], ['pyproject.toml', 'python'], ['requirements.txt', 'python'],
  ['Gemfile', 'ruby'], ['composer.json', 'php'], ['Cargo.toml', 'rust'], ['go.mod', 'go'],
]);

// Static readers for common literal declarations. Never evaluate project code.
export function readManifest(file: string, text: string): ReturnType<typeof parseManifest> {
  if (file === 'package.json') return parseManifest(text);
  const dependencies: ReturnType<typeof parseManifest>['dependencies'] = [];
  const add = (name: string, version = '', scope = 'dependencies') =>
    dependencies.push({ name, version: version.trim(), scope });
  function pythonSpec(spec: string) {
    const m = spec.trim().match(/^([\w.-]+)(?:\[[^\]]+\])?\s*([^;#]*)/);
    if (m) add(m[1].toLowerCase().replace(/[-_.]+/g, '-'), m[2]);
  }
  if (file === 'composer.json') {
    const data: unknown = JSON.parse(text);
    if (!isObject(data)) throw new Error('Invalid composer.json');
    for (const scope of ['require', 'require-dev']) {
      const group = data[scope];
      if (isObject(group)) for (const [name, value] of Object.entries(group)) {
        if (typeof value === 'string') add(name, value, scope);
      }
    }
  } else if (file === 'pom.xml') {
    if (XMLValidator.validate(text) !== true) throw new Error('Invalid XML');
    const doc: unknown = new XMLParser({ processEntities: false, parseTagValue: false,
      removeNSPrefix: true }).parse(text);
    if (!isObject(doc) || !isObject(doc.project)) throw new Error('Expected Maven project');
    const group = doc.project.dependencies;
    const raw = isObject(group) ? group.dependency : [];
    for (const dep of Array.isArray(raw) ? raw : [raw]) {
      if (!isObject(dep) || typeof dep.groupId !== 'string' || typeof dep.artifactId !== 'string') continue;
      add(dep.groupId + ':' + dep.artifactId, typeof dep.version === 'string' ? dep.version : '',
        typeof dep.scope === 'string' ? dep.scope : 'compile');
    }
  } else if (file.startsWith('build.gradle')) {
    const gradle = text.replace(/\/\*[\s\S]*?\*\/|^\s*\/\/.*$/gm, '');
    for (const [, scope, coordinate, version] of gradle.matchAll(/\b(implementation|api|compileOnly|runtimeOnly|testImplementation)\s*\(?\s*['"]([\w.-]+:[\w.-]+)(?::([^'"]+))?['"]/g))
      add(coordinate, version, scope);
  } else if (file === 'go.mod') {
    let group = false;
    for (const raw of text.split(/\r?\n/)) {
      const line = raw.replace(/\/\/.*$/, '').trim();
      if (/^require\s*\($/.test(line)) { group = true; continue; }
      if (line === ')') { group = false; continue; }
      const m = (group ? line : line.match(/^require\s+(.+)/)?.[1] ?? '').match(/^(\S+)\s+(v\S+)$/);
      if (m) add(m[1], m[2], 'require');
    }
  } else if (file === 'Gemfile') {
    for (const [, name, version] of text.matchAll(/^\s*gem\s*\(?\s*['"]([^'"]+)['"](?:\s*,\s*['"]([^'"]+)['"])?/gm))
      add(name, version, 'gem');
  } else if (file === 'requirements.txt') {
    for (const line of text.split(/\r?\n/)) pythonSpec(line);
  } else {
    const doc = parseToml(text);
    function table(value: unknown, scope: string, python = false) {
      if (!isObject(value)) return;
      for (const [key, spec] of Object.entries(value)) {
        if (python && key === 'python') continue;
        const name = isObject(spec) && typeof spec.package === 'string' ? spec.package : key;
        const version = typeof spec === 'string' ? spec : isObject(spec) && typeof spec.version === 'string' ? spec.version : '';
        add(python ? name.toLowerCase() : name, version, scope);
      }
    }
    if (file === 'Cargo.toml') {
      for (const scope of ['dependencies', 'dev-dependencies', 'build-dependencies']) table(doc[scope], scope);
    } else {
      const project = doc.project;
      if (isObject(project) && Array.isArray(project.dependencies))
        for (const spec of project.dependencies) if (typeof spec === 'string') pythonSpec(spec);
      const tool = doc.tool;
      if (isObject(tool) && isObject(tool.poetry)) table(tool.poetry.dependencies, 'dependencies', true);
    }
  }
  return { dependencies, main: null };
}