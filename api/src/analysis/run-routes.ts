// Terminal se API routes dekhne degi.

import 'reflect-metadata';
import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import { PrismaModule } from '../prisma/prisma.module.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { readRoutes } from './routes/read-routes.js';

@Module({ imports: [ConfigModule.forRoot({ isGlobal: true }), PrismaModule] })
class RunnerModule {}
async function main() {
  const [repo, id, format = 'table'] = process.argv.slice(2);
  const uuid = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
  if (!uuid.test(repo) || !uuid.test(id) || !['json', 'table'].includes(format))
    throw new Error('Expected repositoryId analysisId [table|json]');
  const app = await NestFactory.createApplicationContext(RunnerModule, {
    logger: false,
    abortOnError: false,
  });
  try {
    const data = await readRoutes(app.get(PrismaService), repo, id);
    if (format === 'json') console.log(JSON.stringify(data, null, 2));
    else {
      console.log(data.status, data.count, 'route declarations');
      console.table(
        data.routes.map((r) => ({
          method: r.method,
          path: r.path ?? '<dynamic>',
          scope: r.scope,
          handler: r.handler,
          line: r.line,
          calls: r.handlerId
            ? (data.callsByHandler[r.handlerId]?.length ?? 0)
            : '?',
        })),
      );
    }
  } finally {
    await app.close();
  }
}
main().catch((e: unknown) => {
  console.error(e instanceof Error ? e.message : 'Route report failed');
  process.exitCode = 1;
});
