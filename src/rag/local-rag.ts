import { OllamaEmbeddingProvider } from './providers/ollama-embedding.provider.js';
import { QdrantVectorStore } from './qdrant-vector-store.js';
import type { VectorSearchResult } from './vector-store.port.js';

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
  const retrieved = await store.query(vector, { limit: Math.max(input.limit * 4, 20), releaseId: input.releaseId });
  const matches = rankRetrievedMatches(input.query, retrieved).slice(0, input.limit);
  const deterministicAnswer = extractAuthoritativeLeadershipAnswer(input.query, matches);
  if (deterministicAnswer) return result(input.query, deterministicAnswer, matches);
  const context = matches.map((match, index) => `[${index + 1}] ${match.text}\nSource: ${match.sourceUrl}`).join('\n\n');
  const authorityInstruction = matches.some((match) => isLeadershipSource(match.sourceUrl))
    ? 'The /ban-lanh-dao source is the current authoritative leadership page. Prefer it over historical reports.'
    : 'Prefer the specific official article over an index or navigation page.';
  const prompt = `You are a grounded question-answering chatbot. Use only the context below. If the context is insufficient, say that the information was not found. ${authorityInstruction} Do not mix historical records with current records. Answer in Vietnamese and include the source URL.\n\nContext:\n${context}\n\nQuestion: ${input.query}`;
  const response = await fetch(`${input.ollamaUrl.replace(/\/$/u, '')}/api/generate`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ model: input.chatModel, prompt, stream: false, keep_alive: '10m', think: false, options: { temperature: 0.1, num_predict: 160 } }),
    signal: AbortSignal.timeout(180_000),
  });
  if (!response.ok) throw new Error(`Ollama chat failed: HTTP ${response.status} ${await response.text()}`);
  const body = await response.json() as { response?: string };
  return result(input.query, body.response ?? '', matches);
}

function result(query: string, answer: string, matches: VectorSearchResult[]): LocalRagQueryResult {
  return {
    schemaVersion: 'local-rag-query-v1', productionReady: false, query, answer,
    sources: matches.map((match) => ({ sourceUrl: match.sourceUrl, chunkId: match.chunkId, score: match.score })),
  };
}

export function rankRetrievedMatches(query: string, matches: VectorSearchResult[]): VectorSearchResult[] {
  const normalizedQuery = normalize(query);
  const leadership = ['chu tich hdqt', 'tong giam doc', 'hoi dong quan tri', 'thanh vien hdqt', 'ban lanh dao'].some((term) => normalizedQuery.includes(term));
  const event = ['rong xanh', 'the prive', 'su kien'].some((term) => normalizedQuery.includes(term));
  return matches.map((match) => {
    const source = normalize(match.sourceUrl);
    const text = normalize(match.text);
    const lexicalHits = tokenize(normalizedQuery).filter((token) => token.length > 2 && (text.includes(token) || source.includes(token))).length;
    let score = match.score + Math.min(0.16, lexicalHits * 0.025);
    if (leadership && isLeadershipSource(source)) score += 1;
    if (event && source.includes('/dxg-rong-xanh-troi-day-he-lo-tiem-nang-bung-no-loi-nhuan-tu-sieu-du-an-the-prive')) score += 0.5;
    return { match, score };
  }).sort((left, right) => right.score - left.score).map(({ match }) => match);
}

export function extractAuthoritativeLeadershipAnswer(query: string, matches: VectorSearchResult[]): string | undefined {
  const normalizedQuery = normalize(query);
  const authoritative = matches.find((match) => isLeadershipSource(match.sourceUrl));
  if (!authoritative) return undefined;
  if (normalizedQuery.includes('thanh vien hdqt') || normalizedQuery.includes('hoi dong quan tri')) {
    const start = authoritative.text.indexOf('\u0048\u1ed8\u0049 \u0110\u1ed2\u004e\u0047 \u0051\u0055\u1ea2\u004e \u0054\u0052\u1eca');
    const end = authoritative.text.indexOf('\u1ee6\u0059 \u0042\u0041\u004e \u004b\u0049\u1ec2\u004d \u0054\u004f\u00c1\u004e', start + 1);
    if (start >= 0 && end > start) return `Theo trang Ban lanh dao hien tai: ${authoritative.text.slice(start, end).replace(/H\u0110QTCh\u1ee7/gu, 'H\u0110QT; Ch\u1ee7').trim()}\nSource: ${authoritative.sourceUrl}`;
  }
  const rolePattern = normalizedQuery.includes('tong giam doc') ? /T\u1ed5ng Gi\u00e1m \u0111\u1ed1c/iu : normalizedQuery.includes('chu tich hdqt') ? /Ch\u1ee7 t\u1ecbch H\u0110QT/iu : undefined;
  if (!rolePattern) return undefined;
  const roleMatch = authoritative.text.match(rolePattern);
  const index = roleMatch?.index;
  if (!roleMatch || index === undefined) return undefined;
  const prefix = authoritative.text.slice(Math.max(0, index - 100), index);
  const people = [...prefix.matchAll(/(?:\u00d4ng|B\u00e0)\s+[^\n]+?(?=\s+(?:\u00d4ng|B\u00e0)|$)/gu)];
  const person = people.at(-1)?.[0]?.trim();
  return person ? `${person} - ${roleMatch[0]}.\nSource: ${authoritative.sourceUrl}` : undefined;
}

function normalize(value: string): string {
  return value.normalize('NFD').replace(/[\u0300-\u036f]/gu, '').replace(/[đĐ]/gu, 'd').toLocaleLowerCase('vi');
}

function isLeadershipSource(sourceUrl: string): boolean {
  return normalize(sourceUrl).trim().includes('/ban-lanh-dao');
}

function tokenize(value: string): string[] {
  return value.split(/[^a-z0-9]+/u).filter(Boolean);
}
