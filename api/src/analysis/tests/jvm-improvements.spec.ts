import { it, expect } from 'vitest';
import { HttpException } from '@nestjs/common';
import { AnalysisService } from '../analysis.service.js';
import { ParserRegistryService } from '../parsers/parser-registry.service.js';
import { JvmParser } from '../parsers/jvm/jvm.parser.js';
import { loadJvmModules } from '../parsers/jvm/modules.js';
import { analysisFailure, workerDiagnostic } from '../persistence/failure.js';
const registry = new ParserRegistryService();
registry.register(new JvmParser());
const engine = new AnalysisService(registry);
async function run(
  files: Record<string, string>,
  modules = new Map<string, Set<string>>(),
) {
  return (
    await engine.analyzeRepository(
      Object.entries(files).map(([path, content]) => ({
        analysisId: 'a',
        fileId: path,
        path,
        sha: 'x',
        content,
      })),
      { jvmModules: modules },
    )
  ).parsed;
}
it('reads Maven and Gradle coordinates and keeps malformed modules isolated', async () => {
  const data = new Map([
    [
      'a/pom.xml',
      '<project><dependencies><dependency><groupId>org.demo</groupId><artifactId>one</artifactId></dependency></dependencies></project>',
    ],
    ['b/build.gradle.kts', 'implementation("org.test:two:1")'],
    ['c/build.gradle', "api 'org.foo:three:2'"],
    ['bad/pom.xml', '<invalid>'],
  ]);
  const r = await loadJvmModules(
    [...data.keys()].map((path) => ({
      id: path,
      path,
      sha: path,
      size: 100,
      skipReason: null,
    })),
    async () => data,
  );
  expect(r.warnings).toEqual(['bad/pom.xml']);
  expect([...r.modules.values()].map((x) => [...x])).toEqual([
    ['org.demo:one'],
    ['org.test:two'],
    ['org.foo:three'],
    [],
  ]);
});
it('keeps initial and complete source sets separate', async () => {
  const [app, a, b] = await run({
    'complete/src/main/java/App.java':
      'package hello; class App {void run(){G.go();}}',
    'complete/src/main/java/G.java':
      'package hello; class G { static void go(){} }',
    'initial/src/main/java/G.java':
      'package hello; class G { static void go(){} }',
  });
  const target = app.relationships.find((e) => e.kind === 'CALLS')?.targetId;
  expect(target).toBe(a.symbols.at(-1)?.id);
  expect(target).not.toBe(b.symbols.at(-1)?.id);
  expect(app.relationships.filter((e) => e.kind === 'DEPENDS_ON')).toHaveLength(
    1,
  );
});
it('does not borrow an unrelated dependency or a missing local class', async () => {
  const [a] = await run(
    {
      'a/F.java': 'import org.demo.Lib; class F extends Base {}',
      'b/Base.java': 'class Base {}',
    },
    new Map([
      ['a', new Set<string>()],
      ['b', new Set(['org.demo:lib'])],
    ]),
  );
  expect(
    a.relationships.filter((e) => e.resolution === 'UNRESOLVED'),
  ).toHaveLength(2);
});
it('classifies SDK and dependency imports while preserving unknown targets', async () => {
  const [r] = await run(
    {
      'X.java':
        'import java.io.Serializable; import org.springframework.stereotype.Service; import mystery.Test; class X implements Serializable {}',
    },
    new Map([
      ['.', new Set(['org.springframework.boot:spring-boot-starter-web'])],
    ]),
  );
  expect(
    r.relationships.filter((e) => e.resolution === 'EXTERNAL'),
  ).toHaveLength(3);
  expect(
    r.relationships.find((e) => e.targetName === 'mystery.Test')?.resolution,
  ).toBe('UNRESOLVED');
});
it('resolves inherited methods and same-package field dependencies', async () => {
  const [r, b] = await run({
    'A.java': 'class A extends B { Repo db; void run(){super.go();}}',
    'B.java': 'class B { void go(){} }',
    'Repo.java': 'class Repo {}',
  });
  expect(r.relationships.find((e) => e.kind === 'CALLS')?.targetId).toBe(
    b.symbols[2].id,
  );
  expect(r.relationships.filter((e) => e.kind === 'DEPENDS_ON')).toHaveLength(
    2,
  );
});
it('reads Spring Java path arrays and methods', async () => {
  const [r] = await run({
    'A.java':
      'import org.springframework.web.bind.annotation.*; @RestController @RequestMapping("/v1") class A { @RequestMapping(path={"/users/{id}","/alias"}, method=RequestMethod.POST) void save(){} }',
  });
  expect(r.routes?.map((x) => x.path)).toEqual(['/v1/users/{id}', '/v1/alias']);
  expect(r.routes?.[0]).toMatchObject({
    method: 'POST',
    controller: 'A',
    handler: 'save',
    parameters: ['id'],
  });
});
it('reads Spring Kotlin class and method mappings', async () => {
  const [r] = await run({
    'C.kt':
      'package demo\nimport org.springframework.web.bind.annotation.*\n\n@RestController\n@RequestMapping("/api")\nclass C {\n @GetMapping("/{slug}")\n fun get() = 1\n}\n',
  });
  expect(r.routes?.[0]).toMatchObject({
    path: '/api/{slug}',
    method: 'GET',
    handler: 'get',
  });
});
it('does not invent literal paths or routes for unrelated annotations', async () => {
  const [a, b] = await run({
    'A.java':
      'import org.springframework.web.bind.annotation.*; @RestController class A { @GetMapping(PATH) void x(){} }',
    'B.java':
      'import unrelated.Controller; @Controller class B { @GetMapping("/bad") void x(){} }',
  });
  expect(a.routes?.[0].path).toBeNull();
  expect(b.routes).toEqual([]);
});
it('keeps secrets out of worker diagnostics and classifies failures', () => {
  const error = Object.assign(new Error('postgresql://secret'), {
    code: 'P2028',
  });
  expect(analysisFailure(error, 'database')).toContain('timeout');
  expect(analysisFailure(new HttpException('secret', 429), 'source')).toContain(
    'rate limit',
  );
  expect(analysisFailure({ code: 'MODULE_NOT_FOUND' }, 'parser')).toContain(
    'dependency',
  );
  expect(analysisFailure(new Error('wasm error'), 'parser')).toContain(
    'grammar',
  );
  expect(workerDiagnostic(error)).not.toContain('secret');
});

it('keeps class path intact when the handler has no suffix', async () => {
  const [f] = await run({
    'A.java':
      'import org.springframework.web.bind.annotation.*; @RestController @RequestMapping("/books") class A { @GetMapping void all(){} }',
  });
  expect(f.routes?.[0].path).toBe('/books');
});
it('does not inherit private methods or loop on circular bases', async () => {
  const [f] = await run({
    'A.java':
      'class A extends B {void run(){secret();unknown();}} class B extends A {private void secret(){}}',
  });
  expect(
    f.relationships.filter(
      (e) => e.kind === 'CALLS' && e.resolution === 'UNRESOLVED',
    ),
  ).toHaveLength(2);
});
