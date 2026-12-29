import { AiController, AiService } from './ai/ai.js';
import { PersistenceModule } from './analysis/persistence/persistence.module.js';
import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { createObserveModule } from '@nestjs/observe';
import { AppController } from './app.controller.js';
import { AppService } from './app.service.js';
import { GitHubModule } from './github/github.module.js';
import { PrismaModule } from './prisma/prisma.module.js';
import { RepositoriesModule } from './repositories/repositories.module.js';
import { ScannerModule } from './scanner/scanner.module.js';
import { AnalysisModule } from './analysis/analysis.module.js';
import { GraphModule } from './analysis/graph/graph.module.js';
import { AnalysisHttpModule } from './analysis/http/analysis-http.module.js';
import { ChatModule } from './chat/chat.module.js';
import { AiStateModule } from './ai/state.module.js';

export const { ObserveModule, ObserveInstrument } = createObserveModule();

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
    // Distributed tracing, auto-correlated logs, request/job metrics, error
    // telemetry, alarms, and more — out of the box. Sign up at https://observe.nestjs.com,
    // then run `npx @nestjs/observe link` to write your key pair into .env.
    ObserveModule.forRoot({
      appKey: process.env.OBSERVE_APP_KEY ?? 'YOUR_APP_KEY',
      appSecret: process.env.OBSERVE_APP_SECRET ?? 'YOUR_APP_SECRET',
      serviceId: 'api',
    }),
    GitHubModule,
    PrismaModule,
    RepositoriesModule,
    ScannerModule,
    AnalysisModule,
    PersistenceModule,
    GraphModule,
    AnalysisHttpModule,
    ChatModule,
    AiStateModule,
  ],
  controllers: [AppController, AiController],
  providers: [AppService, AiService],
})
export class AppModule {}