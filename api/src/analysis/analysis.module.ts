import { Module } from '@nestjs/common';
import { AnalysisService } from './analysis.service.js';
import { ParserRegistryService } from './parsers/parser-registry.service.js';

@Module({
  providers: [
    ParserRegistryService,
    AnalysisService,
  ],

  exports: [
    AnalysisService,
  ],
})
export class AnalysisModule {}
