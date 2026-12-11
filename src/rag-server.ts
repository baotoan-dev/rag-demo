import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { queryLocalRag } from './rag/local-rag.js';

const port = Number(process.env.RAG_PORT ?? '3000');
const host = process.env.RAG_HOST ?? '127.0.0.1';
const maxConcurrency = Math.max(1, Number(process.env.RAG_MAX_CONCURRENCY ?? '2'));
const maxQueue = Math.max(1, Number(process.env.RAG_MAX_QUEUE ?? '32'));
const cacheTtlMs = Math.max(0, Number(process.env.RAG_CACHE_TTL_MS ?? '300000'));
const cache = new Map<string, { expiresAt: number; value: unknown }>();
let active = 0;
const waiters: Array<() => void> = [];

const server = createServer(async (request, response) => {
  try {
    if (request.method === 'GET' && request.url === '/healthz') return sendJson(response, 200, { status: 'ok', maxConcurrency, active, queued: waiters.length });
    if (request.method !== 'POST' || request.url !== '/query') return sendJson(response, 404, { error: 'not-found' });
    const body = await readJson(request);
    const query = typeof body.query === 'string' ? body.query.trim() : '';
    if (!query) return sendJson(response, 400, { error: 'query is required' });
    if (waiters.length >= maxQueue && active >= maxConcurrency) return sendJson(response, 429, { error: 'rag queue is full', retryAfterMs: 1000 });
    const limit = clamp(Number(body.limit ?? 5), 1, 10);
    const cacheKey = `${query.toLocaleLowerCase('vi')}|${limit}`;
    const cached = cache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) return sendJson(response, 200, { ...cached.value as object, cacheHit: true });
    const result = await withConcurrency(() => queryLocalRag({
      query, limit,
      ollamaUrl: process.env.OLLAMA_URL ?? 'http://127.0.0.1:11434',
      qdrantUrl: process.env.QDRANT_URL ?? 'http://127.0.0.1:6333',
      collection: process.env.RAG_COLLECTION ?? 'ir_crawl_staging_semantic',
      embeddingModel: process.env.EMBED_MODEL ?? 'bge-m3',
      chatModel: process.env.CHAT_MODEL ?? 'qwen3:0.6b',
    }));
    cache.set(cacheKey, { expiresAt: Date.now() + cacheTtlMs, value: result });
    return sendJson(response, 200, { ...result, cacheHit: false });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'internal-error';
    return sendJson(response, message.includes('JSON') ? 400 : 500, { error: message });
  }
});

server.listen(port, host, () => console.log(`RAG API listening on http://${host}:${port}`));

async function withConcurrency<T>(task: () => Promise<T>): Promise<T> {
  if (active >= maxConcurrency) await new Promise<void>((resolve) => waiters.push(resolve));
  active += 1;
  try { return await task(); } finally { active -= 1; waiters.shift()?.(); }
}

async function readJson(request: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    size += buffer.length;
    if (size > 16_384) throw new Error('request body too large');
    chunks.push(buffer);
  }
  const value: unknown = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('JSON body must be an object');
  return value as Record<string, unknown>;
}

function sendJson(response: ServerResponse, status: number, body: unknown): void {
  response.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  response.end(JSON.stringify(body));
}

function clamp(value: number, minimum: number, maximum: number): number {
  return Number.isFinite(value) ? Math.min(maximum, Math.max(minimum, Math.trunc(value))) : minimum;
}
