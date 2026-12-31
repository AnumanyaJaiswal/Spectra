// Usage (from api/, after npm run build):
//   node --env-file=.env test/eval-chat.mjs <analysisId> [--answers]
// Retrieval mode uses one embedding call per question and no answer quota.
import 'reflect-metadata';
import { readFileSync } from 'node:fs';
import { NestFactory } from '@nestjs/core';
import { AppModule } from '../dist/app.module.js';
import { AnswerService } from '../dist/chat/answer.service.js';
import { SearchService } from '../dist/chat/search.service.js';
import { PrismaService } from '../dist/prisma/prisma.service.js';

const [analysisId, mode] = process.argv.slice(2);
const answers = mode === '--answers';
const cases = JSON.parse(
  readFileSync(new URL('./eval-cases.json', import.meta.url)),
);
const app = await NestFactory.createApplicationContext(AppModule, {
  logger: ['error'],
});
const prisma = app.get(PrismaService);
const snapshot =
  analysisId &&
  (await prisma.repositoryAnalysis.findUnique({ where: { id: analysisId } }));
if (!snapshot) {
  console.error('Pass a valid analysisId.');
  await app.close();
  process.exit(1);
}

let passed = 0;
let total = 0;
const times = [];
for (const test of cases) {
  const started = Date.now();
  let found = [];
  let ok = false;
  try {
    if (answers) {
      const result = await app
        .get(AnswerService)
        .answer(snapshot.repositoryId, snapshot.id, test.q);
      found = result.sections.flatMap((s) => s.citations.map((c) => c.path));
    }
    const evidence = await app
      .get(SearchService)
      .retrieve(snapshot.repositoryId, snapshot.id, test.q);
    const items = evidence.items.slice(0, 5);
    if (!answers) found = items.map((i) => i.path);
    ok = test.files.length
      ? found.some((path) => test.files.includes(path)) &&
        (!test.contains || items.some((i) => i.snippet.includes(test.contains)))
      : found.length === 0;
  } catch (error) {
    found = ['ERROR: ' + error.message];
  }
  times.push(Date.now() - started);
  total++;
  if (ok) passed++;
  console.log(
    `${ok ? 'PASS' : 'FAIL'} ${test.q}\n     ${[...new Set(found)].join(', ') || '(nothing)'}`,
  );
  // Stay under the 6 AI calls per minute limit.
  if (answers) await new Promise((r) => setTimeout(r, 11000));
}
times.sort((a, b) => a - b);
const semantic = await prisma.codeChunk.count({
  where: { file: { analysisId: snapshot.id } },
});
console.log(
  `\n${answers ? 'Citation' : 'Hit@5'}: ${passed}/${total}, median ${times[Math.floor(total / 2)]} ms, indexed chunks: ${semantic}`,
);
await app.close();
process.exit(0);
