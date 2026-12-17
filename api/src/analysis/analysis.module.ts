import { RustParser } from './parsers/rust/rust.parser.js';
import { GoParser } from './parsers/go/go.parser.js';
import { NativeParser } from './parsers/native/native.parser.js';
import { JvmParser } from './parsers/jvm/jvm.parser.js';
import { PythonParser } from './parsers/python/python.parser.js';
import { Module } from '@nestjs/common';
import { AnalysisService } from './analysis.service.js';
import { ParserRegistryService } from './parsers/parser-registry.service.js';
import { TypeScriptParser } from './parsers/typescript.parser.js';
import type { CodeParser } from './types/parser.interface.js';

// Add a parser here only when its implementation and tests are ready.
const parsers = [
  TypeScriptParser,
  PythonParser,
  JvmParser,
  NativeParser,
  GoParser,
  RustParser,
];

@Module({
  providers: [
    ...parsers,
    {
      provide: ParserRegistryService,
      inject: parsers,
      useFactory: (...instances: CodeParser[]) => {
        const registry = new ParserRegistryService();
        for (const parser of instances) registry.register(parser);
        return registry;
      },
    },
    AnalysisService,
  ],
  exports: [AnalysisService],
})
export class AnalysisModule {}
