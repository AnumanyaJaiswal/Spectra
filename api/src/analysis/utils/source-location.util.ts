// Use: Jab parser kisi function, class ya method ko identify karega, tab ye utility uski exact starting aur ending position nikalegi. Future mein isi information se Monaco Editor mein code highlight karenge.

import type * as ts from 'typescript';

import type {
  SourcePosition,
  SourceRange,
} from '../types/analysis.types.js';

export function getSourcePosition(
  sourceFile: ts.SourceFile,
  position: number,
): SourcePosition {
  const { line, character } =
    sourceFile.getLineAndCharacterOfPosition(position);

  return {
    line: line + 1, 
    column: character + 1, // +1 isliye kiya kyunki TypeScript positions zero-based hoti hain aur Monaco Editor one-based positions use karta hai
  };
}

export function getSourceRange(
  sourceFile: ts.SourceFile,
  node: ts.Node,
): SourceRange {
  const start = node.getStart(sourceFile);
  const end = node.getEnd();

  return {
    start: getSourcePosition(sourceFile, start),
    end: getSourcePosition(sourceFile, end),
  };
}

export function getFileRange(
  sourceFile: ts.SourceFile,
): SourceRange {
  return {
    start: {
      line: 1,
      column: 1,
    },
    end: getSourcePosition(
      sourceFile,
      sourceFile.getEnd(),
    ),
  };
}