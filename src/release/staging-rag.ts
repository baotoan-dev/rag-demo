import { createHash } from 'node:crypto';
import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { buildApprovedChunks } from '../rag/chunker.js';

export interface StagingRagPackageInput {
  approvedCorpusPath: string;
  outputDirectory: string;
  sourceReleaseId: string;
}

export interface StagingRagPackageManifest {
  schemaVersion: 'rag-staging-v1';
  status: 'staging-only';
  productionUseAllowed: false;
  embeddingAllowed: false;
  releaseId: string;
  sourceReleaseId: string;
  approvedDocuments: number;
  approvedChunks: number;
  excludedFromSourceRelease: 'blocked-and-unresolved-records';
  artifacts: string[];
}

export async function buildStagingRagPackage(input: StagingRagPackageInput): Promise<StagingRagPackageManifest> {
  const source = await readFile(input.approvedCorpusPath, 'utf8');
  const documents = source.split(/\r?\n/).filter(Boolean);
  if (documents.length === 0) throw new Error('Approved corpus is empty');
  const releaseId = `rag-staging-${new Date().toISOString().replace(/[^0-9]/gu, '').slice(0, 14)}`;
  const approvedCorpusPath = join(input.outputDirectory, 'approved', 'approved-corpus.jsonl');
  const approvedChunksPath = join(input.outputDirectory, 'approved', 'approved-chunks.jsonl');
  await mkdir(join(input.outputDirectory, 'approved'), { recursive: true });
  await copyFile(input.approvedCorpusPath, approvedCorpusPath);
  const approvedChunks = await buildApprovedChunks({ approvedCorpusPath, outputPath: approvedChunksPath, releaseId });
  const manifest: StagingRagPackageManifest = {
    schemaVersion: 'rag-staging-v1', status: 'staging-only', productionUseAllowed: false, embeddingAllowed: false,
    releaseId, sourceReleaseId: input.sourceReleaseId, approvedDocuments: documents.length, approvedChunks,
    excludedFromSourceRelease: 'blocked-and-unresolved-records', artifacts: ['approved/approved-corpus.jsonl', 'approved/approved-chunks.jsonl', 'staging-manifest.json'],
  };
  await writeFile(join(input.outputDirectory, 'staging-manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
  await writeFile(join(input.outputDirectory, 'checksums.sha256'), `${await checksum(approvedCorpusPath)}  approved/approved-corpus.jsonl\n${await checksum(approvedChunksPath)}  approved/approved-chunks.jsonl\n`, 'utf8');
  return manifest;
}

async function checksum(path: string): Promise<string> {
  return createHash('sha256').update(await readFile(path)).digest('hex');
}
