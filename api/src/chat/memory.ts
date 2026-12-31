import { randomUUID } from 'node:crypto';
import { Injectable, type OnModuleDestroy } from '@nestjs/common';

export const MEMORY = {
  turns: 4,
  ttlMs: 30 * 60_000,
  conversations: 200,
  answer: 400,
};

export interface Turn {
  question: string;
  answer: string;
}

type Conversation = { analysisId: string; turns: Turn[]; expiresAt: number };

// RAM only: a restart clears everything, and nothing is written to the database.
@Injectable()
export class ConversationMemory implements OnModuleDestroy {
  private readonly items = new Map<string, Conversation>();
  private readonly timer = setInterval(() => this.flush(), 60_000).unref();

  // The random ID is the only key, so it must match the snapshot too.
  get(id: string | undefined, analysisId: string): Turn[] | null {
    this.flush();
    const found = id ? this.items.get(id) : undefined;
    return found && found.analysisId === analysisId ? [...found.turns] : null;
  }

  save(id: string | undefined, analysisId: string, turn: Turn) {
    this.flush();
    const found = id ? this.items.get(id) : undefined;
    const key = found?.analysisId === analysisId ? id! : randomUUID();
    const turns = [
      ...(this.items.get(key)?.turns ?? []),
      { question: turn.question, answer: turn.answer.slice(0, MEMORY.answer) },
    ].slice(-MEMORY.turns);
    // Re-insert so Map order is least recently used first.
    this.items.delete(key);
    this.items.set(key, {
      analysisId,
      turns,
      expiresAt: Date.now() + MEMORY.ttlMs,
    });
    while (this.items.size > MEMORY.conversations)
      this.items.delete(this.items.keys().next().value!);
    return key;
  }

  flush() {
    for (const [id, item] of this.items)
      if (item.expiresAt <= Date.now()) this.items.delete(id);
  }

  onModuleDestroy() {
    clearInterval(this.timer);
    this.items.clear();
  }
}

const REFERENCE =
  /\b(it|its|that|this one|they|them|then|after|before|also|uska|uske|uski|iska|iske|iski|usme|usko|isko|wo|woh|phir|fir|baad|pehle|aur)\b/i;

// A follow-up such as "uske baad kya hota hai?" has nothing to search for alone.
export function searchQuery(question: string, history: Turn[]) {
  const previous = history.at(-1)?.question;
  const vague =
    REFERENCE.test(question) || question.trim().split(/\s+/).length <= 3;
  return previous && vague ? `${question}\n${previous}` : question;
}
