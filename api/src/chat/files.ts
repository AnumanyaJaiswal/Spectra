// Pure helpers for file-level evidence. No database or network calls.
const GENERIC = new Set([
  'index',
  'main',
  'file',
  'code',
  'test',
  'types',
  'utils',
  'app',
  'this',
]);
const OVERVIEW =
  /\b(project|repo|repository)\b.{0,30}\b(kya|what|about|overview|karta|purpose)\b|\b(what|overview|about)\b.{0,30}\b(project|repo|repository)\b/i;

export const FILE_LINES = 60;

export function matchFiles<T extends { path: string }>(
  question: string,
  files: T[],
) {
  const words = new Set(
    (
      question
        .toLowerCase()
        .replace(/(\w),(sh|js|ts|jsx|tsx|json|md|yml|yaml)\b/g, '$1.$2')
        .match(/\.?[a-z0-9][a-z0-9._-]*/g) ?? []
    ).map((w) => w.replace(/^\.|\.+$/g, '')),
  );
  const overview = OVERVIEW.test(question);
  const matches: { file: T; score: number; reason: string }[] = [];
  for (const file of files) {
    const base = file.path.split('/').at(-1)!.toLowerCase();
    const bare = base.replace(/^\./, '');
    const stem = bare.split('.')[0]!;
    let score = 0;
    if (words.has(base) || words.has(bare)) score = 100;
    else if (
      !GENERIC.has(stem) &&
      [...words].some(
        (w) =>
          (w === stem && w.length >= 4) ||
          (w.length >= 6 && stem.startsWith(w)),
      )
    )
      score = 60;
    else if (
      words.has('docker') &&
      /^(docker-)?compose[\w.-]*\.ya?ml$/.test(base)
    )
      score = 60;
    else if (overview && /^readme(\.md)?$/.test(base))
      score = file.path.includes('/') ? 45 : 55;
    else if (overview && base === 'package.json') score = 40;
    if (score) matches.push({ file, score, reason: `file: ${base}` });
  }
  return matches
    .sort((a, b) => b.score - a.score || a.file.path.localeCompare(b.file.path))
    .slice(0, 3);
}

export function chunkText(text: string, size = 50, overlap = 8) {
  const lines = text.split(/\r\n|\r|\n/);
  if (lines.at(-1) === '') lines.pop();
  const chunks: { startLine: number; endLine: number; text: string }[] = [];
  for (let start = 0; start < lines.length; start += size - overlap) {
    const part = lines.slice(start, start + size);
    const joined = part.join('\n');
    // Very long lines (data or minified files) are not useful evidence.
    if (joined.trim() && joined.length <= 6000)
      chunks.push({
        startLine: start + 1,
        endLine: start + part.length,
        text: joined,
      });
    if (start + size >= lines.length) break;
  }
  return chunks;
}