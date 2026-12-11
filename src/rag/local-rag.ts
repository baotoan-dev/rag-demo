import { OllamaEmbeddingProvider } from './providers/ollama-embedding.provider.js';
import { QdrantVectorStore } from './qdrant-vector-store.js';

export interface LocalRagQueryInput {
  query: string;
  ollamaUrl: string;
  qdrantUrl: string;
  collection: string;
  embeddingModel: string;
  chatModel: string;
  limit: number;
  releaseId?: string;
}

export interface LocalRagQueryResult {
  schemaVersion: 'local-rag-query-v1';
  productionReady: false;
  query: string;
  answer: string;
  sources: Array<{ sourceUrl: string; chunkId: string; score: number }>;
}

export async function queryLocalRag(input: LocalRagQueryInput): Promise<LocalRagQueryResult> {
  if (!input.query.trim()) throw new Error('RAG query is required');
  const embeddingProvider = new OllamaEmbeddingProvider(input.ollamaUrl, 1, 180_000, 1);
  const vector = await embeddingProvider.embed({ text: input.query, model: input.embeddingModel });
  const store = new QdrantVectorStore({ baseUrl: input.qdrantUrl, collection: input.collection });
  const matches = await store.query(vector, { limit: input.limit, releaseId: input.releaseId });
  const context = matches.map((match, index) => `[${index + 1}] ${match.text}\nNguồn: ${match.sourceUrl}`).join('\n\n');
  const prompt = `Bạn là chatbot hỏi đáp. Chỉ sử dụng context bên dưới; nếu context không đủ thì nói không tìm thấy thông tin. Trả lời bằng tiếng Việt, ngắn gọn, kèm nguồn URL.\n\nContext:\n${context}\n\nCâu hỏi: ${input.query}`;
  const response = await fetch(`${input.ollamaUrl.replace(/\/$/u, '')}/api/generate`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ model: input.chatModel, prompt, stream: false, options: { temperature: 0.1 } }),
    signal: AbortSignal.timeout(180_000),
  });
  if (!response.ok) throw new Error(`Ollama chat failed: HTTP ${response.status} ${await response.text()}`);
  const body = await response.json() as { response?: string };
  return {
    schemaVersion: 'local-rag-query-v1', productionReady: false, query: input.query,
    answer: body.response ?? '', sources: matches.map((match) => ({ sourceUrl: match.sourceUrl, chunkId: match.chunkId, score: match.score })),
  };
}
