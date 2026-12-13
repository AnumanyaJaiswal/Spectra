// Ab hum woh service banayenge jo decide karegi ki kis file ko kaunsa parser milega.

import { Injectable } from '@nestjs/common';

import { extname } from 'node:path';

import type { CodeParser } from '../types/parser.interface.js';

@Injectable()
export class ParserRegistryService {
  private readonly parsers = new Map<string, CodeParser>(); // Ye JavaScript ka Map data structure hai.

  // Jab hum koi naya parser banayenge toh usko registry mein register karenge.
  register(parser: CodeParser): void {
    const extensions = new Set(
      parser.extensions.map((extension) =>
        extension.trim().toLowerCase(),
      ),
    );

    if (extensions.size === 0) {
      throw new Error(
        `Parser "${parser.name}" has no extensions.`,
      );
    }

    for (const extension of extensions) {
      if (!/^\.[a-z0-9]+$/.test(extension)) {
        throw new Error(
          `Invalid parser extension: ${extension}`,
        );
      }

      const existing = this.parsers.get(extension);

      if (existing) {
        throw new Error(
          `Extension "${extension}" is already registered by "${existing.name}".`,
        );
      }
    }

    for (const extension of extensions) {
      this.parsers.set(extension, parser);
    }
  }

  // Ab Map se .ts extension ka parser retrieve hoga.
  getParser(filePath: string): CodeParser | null {
    const extension = extname(filePath).toLowerCase();

    return this.parsers.get(extension) ?? null;
  }

  // Ye check karta hai ki current registry given file ko parse kar sakti hai ya nahi.
  supports(filePath: string): boolean {
    return this.getParser(filePath) !== null;
  }

  // Registered extensions ki list return karega.
  getSupportedExtensions(): string[] {
    return [...this.parsers.keys()].sort();
  }

  getRegisteredParsers() {
    const uniqueParsers = new Set(this.parsers.values());

    return [...uniqueParsers].map((parser) => ({
      name: parser.name,

      version: parser.version,

      languages: [...parser.languages],

      extensions: [...parser.extensions],
    }));
  }
}