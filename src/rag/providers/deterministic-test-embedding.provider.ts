import { createHash } from 'node:crypto';
import type { EmbeddingProvider } from '../embedding.types.js';

/**
 * Repeatable local fixture only. It is not a semantic embedding model and
 * must never be used as a production RAG index.
 */
export class DeterministicTestEmbeddingProvider implements EmbeddingProvider {
  readonly providerName = 'deterministic-test';
  readonly productionReady = false;

  constructor(private readonly dimensions = 32) {
    if (!Number.isInteger(dimensions) || dimensions <= 0) throw new Error('Embedding dimensions must be a positive integer');
  }

  async embed(input: { text: string; model: string }): Promise<number[]> {
    const values: number[] = [];
    let counter = 0;
    while (values.length < this.dimensions) {
      const digest = createHash('sha256').update(`${input.model}\u0000${input.text}\u0000${counter}`).digest();
      for (const byte of digest) {
        values.push((byte / 127.5) - 1);
        if (values.length === this.dimensions) break;
      }
      counter += 1;
    }
    return values;
  }
}
