import { loadPythonPackages } from '../parsers/python/packages.js';
import { expect, it } from 'vitest';
import { AnalysisService } from '../analysis.service.js';
import { ParserRegistryService } from '../parsers/parser-registry.service.js';
import { TypeScriptParser } from '../parsers/typescript.parser.js';
import { PythonParser } from '../parsers/python/python.parser.js';

const registry = new ParserRegistryService();
registry.register(new PythonParser());
registry.register(new TypeScriptParser());
const engine = new AnalysisService(registry);
async function run(
  files: Record<string, string>,
  pythonPackages = new Map<string, Set<string>>(),
) {
  return (
    await engine.analyzeRepository(
      Object.entries(files).map(([path, content]) => ({
        fileId: path,
        analysisId: 'demo',
        sha: 'fixture',
        path,
        content,
      })),
      { pythonPackages },
    )
  ).parsed;
}
it('uses the nearest manifest and maps distribution names', async () => {
  const texts = new Map([
    ['requirements.txt', 'Pillow==10\nPyYAML'],
    ['sub/pyproject.toml', '[project]\ndependencies=["requests>=2"]'],
  ]);
  const { modules } = await loadPythonPackages(
    [...texts.keys()].map((path) => ({
      path,
      id: path,
      size: 22,
      sha: path,
      skipReason: null,
    })),
    async () => texts,
  );
  const [a, b] = await run(
    {
      'a.py': 'import PIL\nimport yaml as y\ny.load()\nimport requests',
      'sub/b.py': 'import requests\nimport yaml',
    },
    modules,
  );
  expect(
    a.relationships
      .filter((e) => e.resolution === 'EXTERNAL')
      .map((e) => e.targetName),
  ).toEqual(['PIL', 'yaml', 'y.load']);
  expect(
    b.relationships
      .filter((e) => e.resolution === 'EXTERNAL')
      .map((e) => e.targetName),
  ).toEqual(['requests']);
});
it('respects shadowing and unresolved relative imports', async () => {
  const [a] = await run({
    'a.py':
      'import json\njson.load()\nimport os\nos.getcwd()\nlen([])\ndef f(len): return len([])\nfrom . import sys',
    'json.py': 'def load(): pass',
  });
  expect(
    a.relationships
      .filter((e) => e.resolution === 'EXTERNAL')
      .map((e) => e.targetName),
  ).toEqual(['os', 'os.getcwd', 'len']);
  expect(
    a.relationships.find((e) => e.targetName === 'json.load')?.resolution,
  ).toBe('RESOLVED');
});
it('follows package reexports and a simple instance', async () => {
  const [a, , b] = await run({
    'a.py': 'from pkg import Service\ns=Service()\ns.work()',
    'pkg/__init__.py': 'from .core import Service',
    'pkg/core.py': 'class Service:\n def work(self): pass',
  });
  expect(a.relationships.find((e) => e.targetName === 's.work')?.targetId).toBe(
    b.symbols.find((s) => s.name === 'work')!.id,
  );
});
it('combines imported FastAPI prefixes and methods', async () => {
  const [, r] = await run({
    'app.py':
      'from fastapi import FastAPI\nfrom views import router as r\napp=FastAPI()\napp.include_router(r,prefix="/api")',
    'views.py':
      'from fastapi import APIRouter as R\nrouter=R(prefix="/items")\n@router.api_route("/{id}", methods=["GET","POST"])\nasync def load(id): pass',
  });
  expect(r.routes?.map((x) => [x.path, x.method, x.parameters])).toEqual(
    ['GET', 'POST'].map((m) => ['/api/items/{id}', m, ['id']]),
  );
});
it('handles Flask blueprint override and dynamic rules', async () => {
  const [r] = await run({
    'app.py':
      'import flask as f\napp=f.Flask(__name__)\nb=f.Blueprint("b",__name__,url_prefix="/old")\napp.register_blueprint(b,url_prefix="/new")\n@b.route("/<int:id>", methods=["PUT"])\ndef edit(id): pass\n@app.get(PATH)\ndef other(): pass\n@client.get("/false")\ndef ignore(): pass',
  });
  expect(r.routes?.map((x) => [x.method, x.path])).toEqual([
    ['PUT', '/new/<int:id>'],
    ['GET', null],
  ]);
});
it('joins Django URL includes and imported class views', async () => {
  const [, r, v] = await run({
    'urls.py':
      'from django.urls import path, include\nurlpatterns=[path("api/",include("blog.urls"))]',
    'blog/urls.py':
      'from django.urls import path\nfrom . import views\nurlpatterns=[path("post/<int:pk>/",views.Detail.as_view())]',
    'blog/views.py': 'class Detail: pass',
  });
  expect(r.routes?.[0]).toMatchObject({
    framework: 'Django',
    method: 'ANY',
    path: 'api/post/<int:pk>/',
    parameters: ['pk'],
    handlerId: v.symbols[1].id,
  });
});
it('keeps circular reexports unresolved', async () => {
  const [a] = await run({
    'a.py': 'from b import fun\nfun()',
    'b.py': 'from a import fun',
  });
  expect(a.relationships.find((e) => e.kind === 'CALLS')?.resolution).toBe(
    'UNRESOLVED',
  );
});
it('keeps ambiguous nested modules local and does not leak across projects', async () => {
  const [a, , , b] = await run(
    {
      'one/main.py': 'import json',
      'one/json.py': '',
      'one/src/json.py': '',
      'two/main.py': 'import json',
    },
    new Map([
      ['one', new Set<string>()],
      ['two', new Set<string>()],
    ]),
  );
  expect(a.relationships[0].resolution).toBe('UNRESOLVED');
  expect(b.relationships[0].resolution).toBe('EXTERNAL');
});
it('preserves Django raw regex and extracts group names', async () => {
  const [a] = await run({
    'urls.py':
      'from django.urls import re_path\ndef show(): pass\nurlpatterns=[re_path(r"^items/(?P<pk>\\d+)/$",show)]',
  });
  expect(a.routes?.[0]).toMatchObject({
    parameters: ['pk'],
    path: '^items/(?P<pk>\\d+)/$',
  });
});
