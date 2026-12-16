import { expect, it } from 'vitest';
import { AnalysisService } from '../analysis.service.js';
import { ParserRegistryService } from '../parsers/parser-registry.service.js';
import { JvmParser } from '../parsers/jvm/jvm.parser.js';
import { jvmRole, jvmReport } from '../parsers/jvm/report.js';
const registry = new ParserRegistryService();
registry.register(new JvmParser());
const service = new AnalysisService(registry);
const starter = 'org.springframework.boot:spring-boot-starter-webmvc-test';
async function run(files: Record<string, string>, deps: string[] = []) {
  const inputs = Object.entries(files).map(([path, content]) => ({
    fileId: path,
    path,
    analysisId: 'demo',
    sha: 'demo',
    content,
  }));
  return (
    await service.analyzeRepository(inputs, {
      jvmModules: new Map([['.', new Set(deps)]]),
    })
  ).parsed;
}
it('classifies source sets and leaves ordinary scripts alone', () => {
  for (const p of [
    'src/test/java/App.java',
    'app/src/androidTest/kotlin/A.kt',
    'src/commonTest/A.kt',
    'src/testFixtures/X.java',
    'tests/X.java',
  ])
    expect(jvmRole(p)).toBe('testing');
  expect(jvmRole('src/main/java/AppTest.java')).toBe('application');
  expect(jvmRole('tool.kts')).toBe('application');
  expect(jvmRole('settings.gradle.kts')).toBe('configuration');
});
it('recognizes a Gradle call but preserves unknown calls', async () => {
  const [r] = await run({
    'build.gradle.kts':
      'dependencies { implementation("abc:d:1") }\nmystery()\n',
  });
  expect(
    r.relationships.filter((e) => e.metadata?.jvmRule === 'GRADLE_DSL'),
  ).toHaveLength(2);
  expect(
    r.relationships.find((e) => e.targetName === 'mystery')?.resolution,
  ).toBe('UNRESOLVED');
});
it('does not classify a local or non-Gradle implementation function as Gradle', async () => {
  const [a, b] = await run({
    'build.gradle.kts': 'fun implementation(x: Int) = x\nimplementation(2)\n',
    'App.kt': 'fun run() = implementation(3)\n',
  });
  expect(a.relationships.find((e) => e.kind === 'CALLS')?.resolution).toBe(
    'RESOLVED',
  );
  expect(b.relationships.find((e) => e.kind === 'CALLS')?.resolution).toBe(
    'UNRESOLVED',
  );
});
it('requires test scope and module evidence for indirect JUnit imports', async () => {
  const body = 'import org.junit.jupiter.api.Test; class C {}';
  const [a, b] = await run(
    { 'src/test/java/C.java': body, 'src/main/java/F.java': body },
    [starter],
  );
  const [c] = await run({ 'src/test/java/C.java': body });
  expect(
    [a, b, c].map(
      (f) => f.relationships.find((e) => e.kind === 'IMPORTS')?.resolution,
    ),
  ).toEqual(['EXTERNAL', 'UNRESOLVED', 'UNRESOLVED']);
});
it('infers Kotlin atomic and string receivers', async () => {
  const [r] = await run({
    'A.kt':
      'import java.util.concurrent.atomic.AtomicLong\nprivate const val template = "N %s"\nclass A {\n private val n = AtomicLong()\n fun run() = template.format(n.incrementAndGet())\n}\n',
  });
  expect(
    r.relationships.filter((e) => e.metadata?.jvmRule === 'SDK_RECEIVER'),
  ).toHaveLength(2);
});
it('does not guess the target for an unknown method or shadowed field', async () => {
  const [r] = await run({
    'X.java':
      'import java.util.concurrent.atomic.AtomicLong; class X {AtomicLong n; void f(Custom n){ n.incrementAndGet(); this.n.mystery(); this.n.incrementAndGet(); }}',
  });
  expect(
    r.relationships.filter((e) => e.kind === 'CALLS').map((e) => e.resolution),
  ).toEqual(['UNRESOLVED', 'UNRESOLVED', 'EXTERNAL']);
});
it('requires a typed Spring client and refuses unknown chain steps', async () => {
  const [r] = await run(
    {
      'src/test/java/App.java':
        'import org.springframework.test.web.servlet.client.RestTestClient; class App { RestTestClient api; void run(){api.get().uri("/").exchange().expectStatus().isOk();api.get().bogus().exchange();other.get().uri("/");}}',
    },
    [starter],
  );
  expect(
    r.relationships.filter(
      (e) => e.metadata?.jvmRule === 'SPRING_CLIENT_CHAIN',
    ),
  ).toHaveLength(6);
  expect(
    r.relationships.filter(
      (e) => e.kind === 'CALLS' && e.resolution === 'UNRESOLVED',
    ),
  ).toHaveLength(4);
});
it('only recognizes URI builder calls within a supported client lambda', async () => {
  const [r] = await run(
    {
      'src/test/java/App.java':
        'import org.springframework.test.web.servlet.client.RestTestClient; class App { RestTestClient api; void run(){api.get().uri(b -> b.path("/").build()); other.path("/");}}',
    },
    [starter],
  );
  expect(
    r.relationships.filter((e) => e.metadata?.jvmRule === 'SPRING_URI_BUILDER'),
  ).toHaveLength(2);
  expect(
    r.relationships.find((e) => e.targetName === 'other.path')?.resolution,
  ).toBe('UNRESOLVED');
});
it('follows a local return type and creates a file edge', async () => {
  const [a, , c] = await run({
    'A.java': 'class A { B b; void run(){b.make().finish();} }',
    'B.java': 'class B { C make(){return null;} }',
    'C.java': 'class C { void finish(){} }',
  });
  expect(
    a.relationships.find((e) => e.targetName === 'b.make().finish')?.targetId,
  ).toBe(c.symbols[2].id);
  expect(a.relationships.find((e) => e.targetName === 'C.java')?.kind).toBe(
    'DEPENDS_ON',
  );
});
it('keeps same-arity chains ambiguous', async () => {
  const [a] = await run({
    'A.java':
      'class A { B b; void run(){b.make(1).finish();} } class B { C make(int i){return null;} C make(String s){return null;} } class C { void finish(){} }',
  });
  expect(
    a.relationships.find((e) => e.targetName === 'b.make(1).finish')
      ?.resolution,
  ).toBe('UNRESOLVED');
});
it('prevents production links to test-only types', async () => {
  const [a] = await run({
    'src/main/java/App.java': 'class App { void f(){Mock.run();}}',
    'src/test/java/Mock.java': 'class Mock { static void run(){} }',
  });
  expect(a.relationships.find((e) => e.kind === 'CALLS')?.resolution).toBe(
    'UNRESOLVED',
  );
});
it('keeps each relationship in exactly one group', async () => {
  const files = await run({
    'A.java': 'class A {void f(){System.out.println(1);}}',
    'src/test/java/T.java': 'class T { void test(){unknown();}}',
    'build.gradle.kts': 'repositories { mavenCentral() }',
  });
  const report = jvmReport(files);
  const groups = [report.application, report.testing, report.configuration];
  expect(groups.map((g) => g.files)).toEqual([1, 1, 1]);
  expect(groups.reduce((sum, g) => sum + g.relationships, 0)).toBe(
    files.flatMap((f) => f.relationships).length,
  );
  for (const g of groups)
    expect(g.resolved + g.external + g.unresolved + g.inferred).toBe(
      g.relationships,
    );
});
