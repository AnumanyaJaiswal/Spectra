import 'reflect-metadata';
import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import { GraphModule } from './graph/graph.module.js';
import { GraphService } from './graph/graph.service.js';
import { mermaid } from './graph/mermaid.js';

@Module({ imports: [ConfigModule.forRoot({ isGlobal: true }), GraphModule] })
class RunnerModule {}

async function main() {
  const args = process.argv.slice(2);
  const [
    repo,
    analysis,
    view = 'files',
    format = 'json',
    id,
    depth = '2',
    direction = 'out',
  ] = args;
  const uuid = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
  if (
    !uuid.test(repo) ||
    !uuid.test(analysis) ||
    !['files', 'calls', 'inheritance'].includes(view) ||
    !['json', 'mermaid'].includes(format) ||
    (id !== undefined && !uuid.test(id)) ||
    !/^(?:[0-9]|10)$/.test(depth) ||
    !['in', 'out'].includes(direction) ||
    args.length > 7
  )
    throw new Error(
      'Expected repositoryId analysisId [files|calls|inheritance] [json|mermaid] [nodeId depth in|out]',
    );
  const app = await NestFactory.createApplicationContext(RunnerModule, {
    logger: false,
    abortOnError: false,
  });
  try {
    const result = await app
      .get(GraphService)
      .getGraph(
        repo,
        analysis,
        view as 'files' | 'calls' | 'inheritance',
        id
          ? {
              id: id.toLowerCase(),
              depth: Number(depth),
              direction: direction === 'in' ? 'in' : 'out',
            }
          : undefined,
      );
    if (result.staticAnalysisStatus === 'PARTIAL')
      console.error('Warning: partial snapshot');
    console.log(
      format === 'mermaid' ? mermaid(result) : JSON.stringify(result, null, 2),
    );
  } finally {
    await app.close();
  }
}
main().catch((e: unknown) => {
  console.error(e instanceof Error ? e.message : 'Graph failed');
  process.exitCode = 1;
});