// User jo natural language mein question poochta hai, uske according repository ke relevant functions, classes, files aur routes ko identify karke rank karna.

// Keyword Search   
const STOPWORDS = new Set(
  (
    'a an the is are was were be to of in on at for and or how where what which who why when does do done ' +
    'this that it with from after before get gets code file kya kaise kahan kaha kab kaun hai hain ho hota hoti ' +
    'hote ka ki ke ko mein me se par tak aur phir yeh ye woh wo karta karti karte hua hui gaya ' +
    'use used uses project liye kis isme'
  ).split(' '),
);

export function stem(word: string) {
  let w = word.toLowerCase();
  if (w.length > 4) w = w.replace(/ies$/, 'y').replace(/(ing|ed|s)$/, '');
  return w.length > 3 ? w.replace(/e$/, '') : w;
}

export function words(text: string) {
  return text
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .split(/[^A-Za-z0-9]+/)
    .filter(Boolean);
}

export function queryTerms(question: string) {
  const identifiers = new Set(
    (question.match(/[A-Za-z_$][\w$]*/g) ?? [])
      .filter((w) => /[a-z][A-Z]|_/.test(w))
      .map((w) => w.toLowerCase()),
  );
  const terms = [
    ...new Set(
      words(question)
        .map((w) => w.toLowerCase())
        .filter((w) => w.length > 2 && !STOPWORDS.has(w))
        .map(stem),
    ),
  ].slice(0, 8);
  return { identifiers, terms };
}

export interface Candidate {
  id: string;
  name: string;
  qualifiedName: string;
  kind: string;
  startLine: number;
  endLine: number;
  file: { id: string; path: string; sha: string };
}

export interface RouteMatch {
  method: string;
  path: string | null;
}

export interface Ranked {
  symbol: Candidate;
  score: number;
  reasons: string[];
}

const TEST_PATH =
  /(^|\/)(tests?|__tests__)\/|\.(spec|test)\.[^/]+$|_test\.go$/i;

export function scoreCandidate(
  symbol: Candidate,
  query: ReturnType<typeof queryTerms>,
  route?: RouteMatch,
): Ranked {
  const reasons: string[] = [];
  let score = 0;
  const add = (points: number, reason: string) => {
    score += points;
    reasons.push(reason);
  };
  const set = (text: string) => new Set(words(text).map(stem));
  const isFile = symbol.kind === 'FILE';
  const name = set(isFile ? '' : symbol.name);
  const qualified = set(isFile ? '' : symbol.qualifiedName);
  const path = set(symbol.file.path);
  const routeWords = set(route ? `${route.method} ${route.path ?? ''}` : '');

  // Agr identifier directly symbol se match karta hai to 100 points usko diye jayenge
  if (!isFile && query.identifiers.has(symbol.name.toLowerCase()))
    add(100, `exact symbol: ${symbol.name}`);
  for (const term of query.terms) {
    if (name.has(term)) add(10, `name: ${term}`);
    else if (qualified.has(term)) add(5, `qualified name: ${term}`);

    // Agar keyword API route mein milta hai toh 8 points.
    if (routeWords.has(term)) add(8, `route: ${term}`);

    // Agar keyword file path mein milta hai toh 3 points.
    if (path.has(term)) add(3, `path: ${term}`);
  }
  if (TEST_PATH.test(symbol.file.path) && !query.terms.includes('test'))
    score *= 0.3;
  if (['CLASS', 'NAMESPACE', 'FILE'].includes(symbol.kind)) score *= 0.7;
  return { symbol, score, reasons };
}

export function compareRanked(a: Ranked, b: Ranked) {
  const x = a.symbol;
  const y = b.symbol;
  const order = (p: string, q: string) => (p < q ? -1 : p > q ? 1 : 0);
  return (
    b.score - a.score || // 1st priority
    order(x.file.path, y.file.path) || // 2nd priority
    x.startLine - y.startLine || // 3rd priority
    order(x.qualifiedName, y.qualifiedName) // 4th priority
  );
}

export function sourceLines(content: string) {
  const lines = content.split(/\r\n|\r|\n/);
  if (lines.at(-1) === '') lines.pop();
  return lines;
}