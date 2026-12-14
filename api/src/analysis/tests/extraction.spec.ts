import { describe, it, expect } from 'vitest';
import { TypeScriptParser } from '../parsers/typescript.parser.js';

function parse(content: string, path = 'src/demo.ts') {
  return new TypeScriptParser().parse({
    fileId: 'f',
    analysisId: 'a',
    sha: 's',
    path,
    content,
  });
}

describe('Step 4 extraction', () => {
  it('keeps parent ids, decorators, signatures and calls', async () => {
    const r = await parse(`@Injectable()
 export class Users extends Base implements Store {
 @Get('all')
 static async list(limit:number=5,...ids:string[]):Promise<User[]> {
 return repo.fetch?.(limit);
 }
 }`);
    const [file, users, list] = r.symbols;
    expect(users).toMatchObject({
      parentId: file.id,
      isExported: true,
      decorators: [{ name: 'Injectable' }],
    });
    expect(list).toMatchObject({
      parentId: users.id,
      isStatic: true,
      isAsync: true,
      returnType: 'Promise<User[]>',
      parameters: [
        { type: 'number', optional: true, defaultValue: '5' },
        { isRest: true },
      ],
      decorators: [{ name: 'Get', arguments: ["'all'"] }],
    });
    expect(r.calls).toMatchObject([
      {
        callerId: list.id,
        expression: 'repo.fetch',
        calleeName: 'fetch',
        arguments: ['limit'],
        isOptional: true,
      },
    ]);
    for (const [kind, targetName] of [
      ['EXTENDS', 'Base'],
      ['IMPLEMENTS', 'Store'],
    ])
      expect(r.relationships).toContainEqual(
        expect.objectContaining({ kind, targetName, sourceId: users.id }),
      );
    expect(r.relationships).toContainEqual(
      expect.objectContaining({
        kind: 'CONTAINS',
        sourceId: users.id,
        targetId: list.id,
      }),
    );
  });
  it('keeps aliases and separates re-exports', async () => {
    const r = await parse(
      "import D,{type T, a as b} from './a'; export {run as start}; export {run} from './other'; function run(){}",
    );
    expect(r.imports[0].bindings).toMatchObject([
      { importedName: 'default' },
      { isTypeOnly: true },
      { importedName: 'a', localName: 'b' },
    ]);
    expect(r.symbols[1].isExported).toBe(true);
    expect(r.relationships.filter((e) => e.kind === 'EXPORTS')).toMatchObject([
      { targetId: r.symbols[1].id, metadata: { exportedName: 'start' } },
      { targetId: null },
    ]);
  });
  it('attributes nested calls without duplicating arrows', async () => {
    const r = await parse(
      'const f=()=>{function g(){log()} g()} ; f()',
      'demo.js',
    );
    expect(r.symbols.map((s) => s.name)).toEqual(['demo.js', 'f', 'g']);
    expect(r.calls.map((c) => c.callerId)).toEqual([
      r.symbols[2].id,
      r.symbols[1].id,
      r.symbols[0].id,
    ]);
  });
  it('tracks literal dependencies and new expressions', async () => {
    const r = await parse(
      "const A=require('a'); import('b'); new A()",
      'demo.cjs',
    );
    expect(r.imports).toMatchObject([
      { moduleSpecifier: 'a', isDynamic: false },
      { moduleSpecifier: 'b', isDynamic: true },
    ]);
    expect(r.calls).toHaveLength(0);
    expect(r.relationships).toContainEqual(
      expect.objectContaining({
        kind: 'INSTANTIATES',
        targetName: 'A',
        targetId: null,
      }),
    );
  });
  it('records types and source positions', async () => {
    const r = await parse(
      'interface I {run():void}\ntype ID=string; enum Role {Admin}',
    );
    expect(r.symbols.map((s) => s.kind)).toEqual([
      'FILE',
      'INTERFACE',
      'METHOD',
      'TYPE_ALIAS',
      'ENUM',
    ]);
    expect(r.symbols[3].range.start).toEqual({ line: 2, column: 1 });
  });
  it('supports default exports and TSX', async () => {
    const r = await parse(
      'export default function App(){return <div/>}',
      'App.tsx',
    );
    expect(r.exports[0]).toMatchObject({ isDefault: true, name: 'App' });
  });
});
it('uses enclosing function for initializer calls and recognizes CommonJS exports', async () => {
  const r = await parse(
    'function load(){const user=repo.find();return user} module.exports.loadUser=load',
    'demo.cjs',
  );
  expect(r.calls[0].callerId).toBe(r.symbols[1].id);
  expect(r.exports[0]).toMatchObject({
    name: 'load',
    exportedName: 'loadUser',
  });
  expect(r.symbols[1].isExported).toBe(true);
});