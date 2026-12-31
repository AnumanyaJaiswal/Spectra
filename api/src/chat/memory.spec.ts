import { afterEach, vi } from 'vitest';
import { ConversationMemory, MEMORY, searchQuery } from './memory.js';

const turn = (n: number) => ({ question: 'q' + n, answer: 'a' + n });

describe('conversation memory', () => {
  afterEach(() => vi.useRealTimers());

  it('keeps only the last turns of one snapshot', () => {
    const memory = new ConversationMemory();
    const id = memory.save(undefined, 'A', turn(0));
    for (let i = 1; i < 7; i++) expect(memory.save(id, 'A', turn(i))).toBe(id);
    expect(memory.get(id, 'A')!.map((t) => t.question)).toEqual([
      'q3',
      'q4',
      'q5',
      'q6',
    ]);
    expect(memory.get(id, 'B')).toBeNull();
    expect(memory.save(id, 'B', turn(1))).not.toBe(id);
    memory.onModuleDestroy();
  });

  it('flushes after idle time and caps conversations', () => {
    vi.useFakeTimers();
    const memory = new ConversationMemory();
    const first = memory.save(undefined, 'A', turn(1));
    vi.advanceTimersByTime(MEMORY.ttlMs + 1);
    expect(memory.get(first, 'A')).toBeNull();
    const old = memory.save(undefined, 'A', turn(2));
    for (let i = 0; i < MEMORY.conversations; i++)
      memory.save(undefined, 'A', turn(i));
    expect(memory.get(old, 'A')).toBeNull();
    memory.onModuleDestroy();
  });

  it('adds the previous question only for vague follow-ups', () => {
    const history = [{ question: 'where is import queued?', answer: 'x' }];
    expect(searchQuery('uske baad kya hota hai?', history)).toContain(
      'import queued',
    );
    const clear = 'how are repository files cached in database?';
    expect(searchQuery(clear, history)).toBe(clear);
    expect(searchQuery('uske baad?', [])).toBe('uske baad?');
  });
});
