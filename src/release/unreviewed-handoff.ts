import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

export interface UnreviewedHandoffManifest {
  schemaVersion: 'rag-unreviewed-handoff-v1';
  status: 'unreviewed';
  productionUseAllowed: false;
  reviewBypassed: true;
  documents: number;
  chunks: number;
  blockedDocuments: number;
  blockers: string[];
  artifacts: string[];
}

export async function buildUnreviewedHandoff(input: { privacyDirectory: string; diagnosticDirectory: string; outputDirectory: string }): Promise<UnreviewedHandoffManifest> {
  const privacyReport = JSON.parse(await readFile(join(input.privacyDirectory, 'privacy-report.json'), 'utf8')) as { documentsSelected: number; blocked: number; needsReview: number; duplicateDocuments: number; versionNeedsReview: number };
  const chunkReport = JSON.parse(await readFile(join(input.diagnosticDirectory, 'chunk-report.json'), 'utf8')) as { chunksCreated: number; documentsBlocked: number; notForEmbedding: boolean };
  await mkdir(input.outputDirectory, { recursive: true });
  await copyFile(join(input.privacyDirectory, 'privacy-reviewed-documents.jsonl'), join(input.outputDirectory, 'unreviewed-documents.jsonl'));
  await copyFile(join(input.privacyDirectory, 'privacy-audit.jsonl'), join(input.outputDirectory, 'privacy-audit.jsonl'));
  await copyFile(join(input.diagnosticDirectory, 'diagnostic-chunks.jsonl'), join(input.outputDirectory, 'unreviewed-chunks.jsonl'));
  const blockers = ['human-approval-bypassed'];
  if (privacyReport.blocked > 0) blockers.push('blocked-documents-present');
  if (privacyReport.needsReview > 0) blockers.push('privacy-review-required');
  if (privacyReport.duplicateDocuments > 0) blockers.push('duplicate-review-required');
  if (privacyReport.versionNeedsReview > 0) blockers.push('version-review-required');
  if (chunkReport.documentsBlocked > 0) blockers.push('extraction-incomplete');
  const manifest: UnreviewedHandoffManifest = {
    schemaVersion: 'rag-unreviewed-handoff-v1', status: 'unreviewed', productionUseAllowed: false, reviewBypassed: true,
    documents: privacyReport.documentsSelected, chunks: chunkReport.chunksCreated, blockedDocuments: privacyReport.blocked,
    blockers, artifacts: ['unreviewed-documents.jsonl', 'unreviewed-chunks.jsonl', 'privacy-audit.jsonl', 'handoff-manifest.json'],
  };
  await writeFile(join(input.outputDirectory, 'handoff-manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
  return manifest;
}
