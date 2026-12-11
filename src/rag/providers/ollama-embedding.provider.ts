import type { EmbeddingProvider } from '../embedding.types.js';

interface OllamaEmbedResponse {
  embeddings?: number[][];
  embedding?: number[];
}

export interface BatchEmbeddingProvider extends EmbeddingProvider {
  embedBatch(input: { texts: string[]; model: string }): Promise<number[][]>;
}

/** Local semantic embedding provider backed by Ollama's /api/embed endpoint. */
export class OllamaEmbeddingProvider implements BatchEmbeddingProvider {
  readonly providerName = 'ollama';
  readonly productionReady = false;

  constructor(
    private readonly baseUrl = 'http://127.0.0.1:11434',
    private readonly batchSize = 8,
    private readonly timeoutMs = 180_000,
    private readonly parallelism = 1,
  ) {}

  async embed(input: { text: string; model: string }): Promise<number[]> {
    const [vector] = await this.embedBatch({ texts: [input.text], model: input.model });
    if (!vector) throw new Error('Ollama returned no embedding');
    return vector;
  }

  async embedBatch(input: { texts: string[]; model: string }): Promise<number[][]> {
    if (input.texts.length === 0) return [];
    if (!input.model.trim()) throw new Error('Ollama embedding model is required');
    const batches: Array<{ offset: number; texts: string[] }> = [];
    for (let offset = 0; offset < input.texts.length; offset += this.batchSize) batches.push({ offset, texts: input.texts.slice(offset, offset + this.batchSize) });
    const results = new Array<number[][]>(batches.length);
    let nextBatch = 0;
    const worker = async (): Promise<void> => {
      while (nextBatch < batches.length) {
        const index = nextBatch;
        nextBatch += 1;
        const { texts } = batches[index];
        results[index] = await this.embedBatchRequest(texts, input.model);
      }
    };
    await Promise.all(Array.from({ length: Math.max(1, this.parallelism) }, () => worker()));
    return results.flat();
  }

  private async embedBatchRequest(texts: string[], model: string): Promise<number[][]> {
      const response = await fetch(`${this.baseUrl}/api/embed`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ model, input: texts }),
        signal: AbortSignal.timeout(this.timeoutMs),
      });
      if (!response.ok) throw new Error(`Ollama embedding failed: HTTP ${response.status} ${await response.text()}`);
      const body = await response.json() as OllamaEmbedResponse;
      const vectors = body.embeddings ?? (body.embedding ? [body.embedding] : undefined);
      if (!vectors || vectors.length !== texts.length) throw new Error(`Ollama returned ${vectors?.length ?? 0} embeddings for ${texts.length} texts`);
      return vectors;
  }
}
