import type {
  FileAnalysisResult as Result,
  ExtractedSymbol as Sym,
} from '../../types/analysis.types.js';
import { chains } from './chain.js';
import { jvmRole } from './report.js';

const gradle = new Set([
  'plugins',
  'id',
  'kotlin',
  'java',
  'toolchain',
  'JavaLanguageVersion.of',
  'repositories',
  'mavenCentral',
  'dependencies',
  'implementation',
  'api',
  'compileOnly',
  'runtimeOnly',
  'testImplementation',
  'testRuntimeOnly',
  'compilerOptions',
  'freeCompilerArgs.addAll',
  'tasks.withType',
  'useJUnitPlatform',
  'pluginManagement',
  'dependencyResolutionManagement',
  'gradlePluginPortal',
  'include',
  'google',
  'mavenLocal',
  'kapt',
  'annotationProcessor',
]);
const flow: Record<string, Record<string, string>> = {
  client: {
    get: 'request',
    post: 'request',
    put: 'request',
    patch: 'request',
    delete: 'request',
    head: 'request',
    options: 'request',
  },
  request: {
    uri: 'request',
    header: 'request',
    accept: 'request',
    contentType: 'request',
    body: 'request',
    exchange: 'response',
  },
  response: {
    expectStatus: 'status',
    expectBody: 'body',
    expectHeader: 'headers',
  },
  status: {
    isOk: 'response',
    isCreated: 'response',
    isNotFound: 'response',
    isNoContent: 'response',
    isBadRequest: 'response',
    isEqualTo: 'response',
  },
  headers: {
    contentType: 'response',
    exists: 'response',
    valueEquals: 'response',
  },
  body: { jsonPath: 'json', json: 'body', isEqualTo: 'body', isEmpty: 'end' },
  json: {
    isEqualTo: 'body',
    exists: 'body',
    isArray: 'body',
    isNotEmpty: 'body',
  },
  uri: { path: 'uri', queryParam: 'uri', build: 'end' },
};
function follows(steps: string[], state: string) {
  for (const step of steps) {
    const choices = flow[state];
    if (!choices || !Object.hasOwn(choices, step)) return false;
    state = choices[step];
  }
  return steps.length > 0;
}
const sdk: Record<string, Set<string>> = {
  'java.util.concurrent.atomic.AtomicLong': new Set([
    'incrementAndGet',
    'getAndIncrement',
    'get',
    'set',
    'addAndGet',
    'decrementAndGet',
    'compareAndSet',
  ]),
  'java.util.concurrent.atomic.AtomicInteger': new Set([
    'incrementAndGet',
    'getAndIncrement',
    'get',
    'set',
    'addAndGet',
    'decrementAndGet',
    'compareAndSet',
  ]),
  'java.lang.String': new Set([
    'format',
    'formatted',
    'trim',
    'isEmpty',
    'substring',
    'startsWith',
    'endsWith',
    'length',
    'equals',
    'contains',
    'toUpperCase',
    'toLowerCase',
  ]),
};
const client = 'org.springframework.test.web.servlet.client.RestTestClient';
export function refine(
  f: Result,
  deps: Set<string>,
  ids: Map<string, Sym>,
  members: Map<string, Sym[]>,
  localType: (name: string) => Sym | undefined,
  typesByFile: Map<string, (name: string) => Sym | undefined>,
) {
  const role = jvmRole(f.path);
  const imported = new Map<string, string>();
  const shadow = new Set(f.symbols.slice(1).map((s) => s.name));
  for (const e of f.relationships) {
    if (e.kind !== 'IMPORTS' || e.resolution !== 'EXTERNAL') continue;
    const alias = String(e.metadata?.localName);
    imported.set(alias, imported.has(alias) ? '' : e.targetName);
  }
  function receiver(source: string, raw: string) {
    const explicit = raw.startsWith('this.');
    const name = raw.replace(/^this\./, '');
    let s = ids.get(source);
    while (s) {
      if (!explicit || s.kind === 'CLASS') {
        const param = s.parameters.find((p) => p.name === name);
        const choices = members.get(s.id + ':' + name);
        if (param || choices) {
          if (!param && choices?.length !== 1) return;
          const decl = choices?.[0];
          const declared = param ? param.type : decl?.returnType;
          const t = (
            declared && declared !== 'var'
              ? declared
              : param
                ? ''
                : String(decl?.metadata?.inferredType ?? '')
          ).replace(/\?$/, '');
          if (!t) return;
          const local = localType(t);
          if (local) return local;
          if (shadow.has(t)) return;
          if (imported.has(t)) return imported.get(t);
          if (t === 'String' || t === 'kotlin.String')
            return 'java.lang.String';
          if (Object.hasOwn(sdk, t)) return t;
          return;
        }
        if (explicit) return;
      }
      s = s.parentId ? ids.get(s.parentId) : undefined;
    }
  }
  const junit4 = role === 'testing' && deps.has('junit:junit');
  const hasAssertWildcard =
    junit4 && f.imports.some((i) => i.moduleSpecifier === 'org.junit.Assert.*');
  const hasHamcrest =
    junit4 &&
    f.imports.some(
      (i) => i.moduleSpecifier === 'org.hamcrest.CoreMatchers.containsString',
    );
  const junit =
    role === 'testing' &&
    [...deps].find(
      (d) =>
        /^org\.springframework\.boot:spring-boot-starter(?:-webmvc|-data-jdbc)?-test$/.test(
          d,
        ) ||
        d === 'org.jetbrains.kotlin:kotlin-test-junit5' ||
        d === 'org.junit.jupiter:junit-jupiter',
    );
  for (const e of f.relationships) {
    e.metadata = { ...e.metadata, jvmRole: role };
    if (e.resolution !== 'UNRESOLVED') continue;
    function mark(rule: string, evidence: string) {
      e.resolution = 'EXTERNAL';
      e.metadata = { ...e.metadata, jvmRule: rule, evidence };
    }
    if (
      e.kind === 'IMPORTS' &&
      junit &&
      e.targetName.startsWith('org.junit.jupiter.api.') &&
      !localType(e.targetName)
    ) {
      mark('JUNIT_TEST_DEPENDENCY', junit);
      continue;
    }
    if (
      e.kind === 'IMPORTS' &&
      hasHamcrest &&
      e.targetName === 'org.hamcrest.CoreMatchers.containsString' &&
      !localType('org.hamcrest.CoreMatchers')
    ) {
      mark('HAMCREST_TEST_DEPENDENCY', 'junit:junit');
      continue;
    }
    if (e.kind !== 'CALLS') continue;
    if (
      hasAssertWildcard &&
      [
        'assertThat',
        'assertEquals',
        'assertTrue',
        'assertFalse',
        'assertNull',
        'assertNotNull',
      ].includes(e.targetName) &&
      !shadow.has(e.targetName)
    ) {
      mark('JUNIT_ASSERT', 'org.junit.Assert.*');
      continue;
    }
    if (
      hasHamcrest &&
      e.targetName === 'containsString' &&
      !shadow.has('containsString')
    ) {
      mark('HAMCREST_TEST_DEPENDENCY', 'junit:junit');
      continue;
    }
    if (
      /^System\.(?:out|err)\.(?:print|println|printf)$/.test(e.targetName) &&
      !shadow.has('System') &&
      !imported.has('System') &&
      !localType('System') &&
      !ids.get(e.sourceId)?.parameters.some((p) => p.name === 'System')
    ) {
      mark('SDK_RECEIVER', 'java.lang.System');
      continue;
    }
    if (
      role === 'configuration' &&
      gradle.has(e.targetName) &&
      !shadow.has(e.targetName.split('.')[0]) &&
      !f.imports.some((i) =>
        i.bindings.some((b) => b.localName === e.targetName),
      ) &&
      !ids.get(e.sourceId)?.parameters.some((p) => p.name === e.targetName)
    ) {
      mark('GRADLE_DSL', 'Gradle Kotlin DSL');
      continue;
    }
    const c = chains.get(e);
    if (!c) continue;
    const t = receiver(e.sourceId, c.uriOwner ?? c.receiver);
    if (!t) continue;
    if (typeof t !== 'string') {
      // Follow only unique local method signatures with an explicit return type.
      if (c.steps.length < 2 || c.uriOwner) continue;
      let owner: Sym | undefined = t;
      for (let i = 0; i < c.steps.length && owner; i++) {
        const matches: Sym[] = (
          members.get(owner.id + ':' + c.steps[i]) ?? []
        ).filter(
          (m) =>
            m.kind === 'METHOD' &&
            m.parameters.length === c.arity[i] &&
            !m.metadata?.private,
        );
        if (matches.length !== 1) break;
        const hit: Sym = matches[0];
        if (i === c.steps.length - 1) {
          e.targetId = hit.id;
          e.resolution = 'RESOLVED';
          e.metadata = {
            ...e.metadata,
            jvmRule: 'LOCAL_CHAIN',
            evidence: 'unique return types',
          };
          break;
        }
        owner = hit.returnType
          ? typesByFile.get(hit.fileId)?.(hit.returnType)
          : undefined;
      }
      continue;
    }
    if (t === client && follows(c.steps, c.uriOwner ? 'uri' : 'client')) {
      mark(c.uriOwner ? 'SPRING_URI_BUILDER' : 'SPRING_CLIENT_CHAIN', t);
    } else if (
      !c.uriOwner &&
      c.steps.length === 1 &&
      Object.hasOwn(sdk, t) &&
      sdk[t].has(c.steps[0])
    ) {
      mark('SDK_RECEIVER', t);
    }
  }
}
