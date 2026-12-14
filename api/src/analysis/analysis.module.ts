import { Module } from '@nestjs/common';

import { AnalysisService } from './analysis.service.js';

import {
  ParserRegistryService,
} from './parsers/parser-registry.service.js';

import {
  TypeScriptParser,
} from './parsers/typescript.parser.js';

@Module({
  providers: [
    TypeScriptParser,

    {
      provide: ParserRegistryService,

      inject: [TypeScriptParser],

      useFactory: (
        typeScriptParser: TypeScriptParser,
      ): ParserRegistryService => {
        const registry = new ParserRegistryService();

        registry.register(typeScriptParser);

        return registry;
      },
    },

    AnalysisService,
  ],

  exports: [
    AnalysisService,
  ],
})
export class AnalysisModule {}