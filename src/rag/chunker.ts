import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import type { PrivacyReviewedDocument } from '../privacy/privacy.types.js';

export interface DiagnosticChunk {
  chunkId: string;
  documentId: string;
  sourceUrl: string;
  language: 'vn' | 'en';
  pageNumber: number;
  text: string;
  tokenCount: number;
  contentHash: string;
  normalizedTextHash: string;
  reportingPeriodCandidates: string[];
  privacyStatus: string;
  approvalStatus: 'not-approved';
  qualityStatus: 'diagnostic-only';
  notForEmbedding: true;
}

export interface DiagnosticChunkReport {
  documentsSelected: number;
  documentsChunked: number;
  documentsBlocked: number;
  chunksCreated: number;
  diagnosticOnly: true;
  notForEmbedding: true;
  exclusionReasons: Record<string, number>;
}

export interface DiagnosticChunkInput {
  privacyDirectory: string;
  outputDirectory: string;
  maxTokens?: number;
  overlapTokens?: number;
}

export interface ApprovedChunkInput {
  approvedCorpusPath: string;
  outputPath: string;
  releaseId: string;
  maxTokens?: number;
  overlapTokens?: number;
}

type ApprovedDocument = Omit<PrivacyReviewedDocument, 'approvalStatus' | 'ragEligible'> & { approvalStatus: 'approved'; ragEligible: true };

export async function createDiagnosticChunks(input: DiagnosticChunkInput): Promise<DiagnosticChunkReport> {
  const source = await readFile(join(input.privacyDirectory, 'privacy-reviewed-documents.jsonl'), 'utf8');
  const documents = source.split(/\r?\n/).filter(Boolean).map((line) => JSON.parse(line) as PrivacyReviewedDocument);
  const maxTokens = input.maxTokens ?? 700;
  const overlapTokens = input.overlapTokens ?? 80;
  if (maxTokens <= 0 || overlapTokens < 0 || overlapTokens >= maxTokens) throw new Error('Invalid chunk size or overlap');
  const chunks: DiagnosticChunk[] = [];
  const report: DiagnosticChunkReport = { documentsSelected: documents.length, documentsChunked: 0, documentsBlocked: 0, chunksCreated: 0, diagnosticOnly: true, notForEmbedding: true, exclusionReasons: {} };

  for (const document of documents) {
    if (document.status !== 'extracted' || document.qualityStatus !== 'ready-for-review' || !document.text.trim()) {
      report.documentsBlocked += 1;
      const reason = document.status !== 'extracted' ? document.status : 'quality-not-ready';
      report.exclusionReasons[reason] = (report.exclusionReasons[reason] ?? 0) + 1;
      continue;
    }
    report.documentsChunked += 1;
    const pages = document.pages.length > 0 ? document.pages : [{ pageNumber: 1, text: document.text }];
    for (const page of pages) {
      const words = page.text.trim().split(/\s+/u).filter(Boolean);
      for (const tokens of splitWithOverlap(words, maxTokens, overlapTokens)) {
        const text = tokens.join(' ').trim();
        if (!text) continue;
        chunks.push({
          chunkId: hash(`${document.documentId}:${page.pageNumber}:${chunks.length}`),
          documentId: document.documentId,
          sourceUrl: document.sourceUrl,
          language: document.language,
          pageNumber: page.pageNumber,
          text,
          tokenCount: tokens.length,
          contentHash: document.originalContentHash,
          normalizedTextHash: document.normalizedTextHash,
          reportingPeriodCandidates: document.reportingPeriodCandidates,
          privacyStatus: document.privacyStatus,
          approvalStatus: 'not-approved',
          qualityStatus: 'diagnostic-only',
          notForEmbedding: true,
        });
      }
    }
  }
  report.chunksCreated = chunks.length;
  await mkdir(input.outputDirectory, { recursive: true });
  await writeFile(join(input.outputDirectory, 'diagnostic-chunks.jsonl'), chunks.map((chunk) => JSON.stringify(chunk)).join('\n') + (chunks.length ? '\n' : ''), 'utf8');
  await writeFile(join(input.outputDirectory, 'chunk-report.json'), `${JSON.stringify(report, null, 2)}\n`, 'utf8');
  return report;
}

export async function buildApprovedChunks(input: ApprovedChunkInput): Promise<number> {
  const source = await readFile(input.approvedCorpusPath, 'utf8');
  const documents = source.split(/\r?\n/).filter(Boolean).map((line) => JSON.parse(line) as ApprovedDocument);
  const maxTokens = input.maxTokens ?? 700;
  const overlapTokens = input.overlapTokens ?? 80;
  if (maxTokens <= 0 || overlapTokens < 0 || overlapTokens >= maxTokens) throw new Error('Invalid chunk size or overlap');
  const chunks: Array<Record<string, unknown>> = [];
  for (const document of documents) {
    const gateFailures = approvedDocumentGateFailures(document);
    if (gateFailures.length > 0) throw new Error(`Approved document ${document.documentId} failed release gate: ${gateFailures.join(',')}`);
    const pages = document.pages.length > 0 ? document.pages : [{ pageNumber: 1, text: document.text }];
    let chunkIndex = 0;
    for (const page of pages) {
      const words = page.text.trim().split(/\s+/u).filter(Boolean);
      for (const tokens of splitWithOverlap(words, maxTokens, overlapTokens)) {
        const text = tokens.join(' ').trim();
        if (!text) continue;
        chunks.push({
          schemaVersion: 'rag-chunk-v1', releaseId: input.releaseId, chunkId: hash(`${input.releaseId}:${document.documentId}:${page.pageNumber}:${chunkIndex}`), documentId: document.documentId, chunkIndex,
          text, language: document.language, tokenCount: tokens.length, pageNumber: page.pageNumber, sourceUrl: document.sourceUrl, sourcePageUrls: document.sourcePageUrls ?? [], reportingPeriodCandidates: document.reportingPeriodCandidates,
          versionLabel: document.versionLabel, documentSha256: document.originalContentHash, chunkTextSha256: hash(text), qualityStatus: 'approved', privacyStatus: document.privacyStatus, approvalStatus: 'approved', indexEligible: true,
        });
        chunkIndex += 1;
      }
    }
  }
  await mkdir(dirname(input.outputPath), { recursive: true });
  await writeFile(input.outputPath, chunks.map((chunk) => JSON.stringify(chunk)).join('\n') + (chunks.length ? '\n' : ''), 'utf8');
  return chunks.length;
}

function approvedDocumentGateFailures(document: ApprovedDocument): string[] {
  const candidate = document as ApprovedDocument & Record<string, unknown>;
  const failures: string[] = [];
  if (document.approvalStatus !== 'approved' || document.ragEligible !== true) failures.push('approval-status');
  if (document.status !== 'extracted') failures.push('extraction-status');
  if (document.qualityStatus !== 'ready-for-review') failures.push('quality-status');
  if (document.privacyStatus === 'needs-review' && (candidate.privacyDisposition !== 'redacted-approved' || document.redactions.length === 0)) failures.push('privacy-status');
  if (document.duplicateOf) failures.push('duplicate-not-canonical');
  if (document.versionStatus === 'needs-review') failures.push('version-not-resolved');
  if (document.provenanceStatus !== 'complete') failures.push('provenance-incomplete');
  if (document.languageStatus === 'mixed-needs-review') failures.push('language-not-separated');
  if (!document.sourceUrl || !document.documentId || !document.text.trim()) failures.push('source-or-text-missing');
  if (!candidate.approvedBy || !candidate.approvedAt || !candidate.policyVersion) failures.push('approval-audit-fields-missing');
  return failures;
}

function splitWithOverlap(words: string[], maxTokens: number, overlapTokens: number): string[][] {
  if (words.length === 0) return [];
  const result: string[][] = [];
  const step = maxTokens - overlapTokens;
  for (let start = 0; start < words.length; start += step) {
    result.push(words.slice(start, start + maxTokens));
    if (start + maxTokens >= words.length) break;
  }
  return result;
}

function hash(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}
