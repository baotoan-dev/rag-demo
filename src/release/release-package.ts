import { createHash } from 'node:crypto';
import { copyFile, mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join, relative, sep } from 'node:path';
import { buildApprovedChunks } from '../rag/chunker.js';

export interface ReleasePackageInput {
  approvalDirectory: string;
  privacyDirectory: string;
  diagnosticDirectory: string;
  extractionDirectory?: string;
  outputDirectory: string;
  pipelineVersion?: string;
}

export interface ReleaseArtifact {
  name: string;
  path: string;
  sha256: string;
  bytes: number;
  role: 'candidate' | 'diagnostic' | 'approval' | 'release-input' | 'report';
  allowedForEmbedding: boolean;
}

export interface ReleaseManifest {
  schemaVersion: 'rag-release-v1';
  releaseId: string;
  generatedAt: string;
  pipelineVersion: string;
  policyVersion: string;
  scope: 'bounded-staging';
  releaseStatus: 'ready' | 'blocked';
  embeddingAllowed: boolean;
  blockers: string[];
  counts: {
    documentsSelected: number;
    approved: number;
    pending: number;
    rejected: number;
    blocked: number;
    diagnosticChunks: number;
  };
  artifacts: ReleaseArtifact[];
}

export async function buildReleasePackage(input: ReleasePackageInput): Promise<ReleaseManifest> {
  const approvalReport = await readJson<ApprovalReport>(join(input.approvalDirectory, 'approval-report.json'));
  const privacyReport = await readJson<PrivacyReport>(join(input.privacyDirectory, 'privacy-report.json'));
  const diagnosticReport = await readJson<DiagnosticReport>(join(input.diagnosticDirectory, 'chunk-report.json'));
  const extractionReport = await readJson<ExtractionReport>(join(input.extractionDirectory ?? join(input.privacyDirectory, '..', 'staging-extracted'), 'extraction-report.json'));
  const blockers = collectBlockers(approvalReport, privacyReport, diagnosticReport, extractionReport);
  const status = blockers.length === 0 ? 'ready' : 'blocked';
  const releaseId = `ir-corpus-${new Date().toISOString().replace(/[^0-9]/gu, '').slice(0, 14)}`;
  await mkdir(input.outputDirectory, { recursive: true });

  const artifacts: ReleaseArtifact[] = [];
  await addArtifact(artifacts, input.outputDirectory, join(input.privacyDirectory, 'privacy-reviewed-documents.jsonl'), join(input.outputDirectory, 'candidate', 'privacy-reviewed-documents.jsonl'), 'candidate', false);
  await addArtifact(artifacts, input.outputDirectory, join(input.privacyDirectory, 'privacy-audit.jsonl'), join(input.outputDirectory, 'candidate', 'privacy-audit.jsonl'), 'candidate', false);
  await addArtifact(artifacts, input.outputDirectory, join(input.diagnosticDirectory, 'diagnostic-chunks.jsonl'), join(input.outputDirectory, 'diagnostic', 'diagnostic-chunks.jsonl'), 'diagnostic', false);
  await addArtifact(artifacts, input.outputDirectory, join(input.approvalDirectory, 'approval-ledger.jsonl'), join(input.outputDirectory, 'approval', 'approval-ledger.jsonl'), 'approval', false);
  await addArtifact(artifacts, input.outputDirectory, join(input.approvalDirectory, 'approved-corpus.jsonl'), join(input.outputDirectory, 'approved', 'approved-corpus.jsonl'), 'release-input', status === 'ready');
  await addArtifact(artifacts, input.outputDirectory, join(input.privacyDirectory, 'privacy-report.json'), join(input.outputDirectory, 'reports', 'privacy-report.json'), 'report', false);
  await addArtifact(artifacts, input.outputDirectory, join(input.diagnosticDirectory, 'chunk-report.json'), join(input.outputDirectory, 'reports', 'chunk-report.json'), 'report', false);
  await addArtifact(artifacts, input.outputDirectory, join(input.approvalDirectory, 'approval-report.json'), join(input.outputDirectory, 'reports', 'approval-report.json'), 'report', false);
  await writeProvenanceArtifact(join(input.diagnosticDirectory, 'diagnostic-chunks.jsonl'), join(input.outputDirectory, 'provenance', 'provenance.jsonl'));
  await writeEvaluationTemplate(join(input.outputDirectory, 'evaluation', 'questions.template.jsonl'));
  await addArtifact(artifacts, input.outputDirectory, join(input.outputDirectory, 'provenance', 'provenance.jsonl'), join(input.outputDirectory, 'provenance', 'provenance.jsonl'), 'candidate', false);
  await addArtifact(artifacts, input.outputDirectory, join(input.outputDirectory, 'evaluation', 'questions.template.jsonl'), join(input.outputDirectory, 'evaluation', 'questions.template.jsonl'), 'report', false);
  if (status === 'ready') {
    const approvedCorpusPath = join(input.outputDirectory, 'approved', 'approved-corpus.jsonl');
    const approvedChunksPath = join(input.outputDirectory, 'approved', 'approved-chunks.jsonl');
    await buildApprovedChunks({ approvedCorpusPath, outputPath: approvedChunksPath, releaseId });
    await addArtifact(artifacts, input.outputDirectory, approvedChunksPath, approvedChunksPath, 'release-input', true);
  }

  const manifest: ReleaseManifest = {
    schemaVersion: 'rag-release-v1',
    releaseId,
    generatedAt: new Date().toISOString(),
    pipelineVersion: input.pipelineVersion ?? '0.1.0',
    policyVersion: 'privacy-policy-v1',
    scope: 'bounded-staging',
    releaseStatus: status,
    embeddingAllowed: status === 'ready',
    blockers,
    counts: {
      documentsSelected: approvalReport.documentsSelected,
      approved: approvalReport.approved,
      pending: approvalReport.pending,
      rejected: approvalReport.rejected,
      blocked: approvalReport.blocked,
      diagnosticChunks: diagnosticReport.chunksCreated,
    },
    artifacts,
  };
  await writeFile(join(input.outputDirectory, 'release-manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
  await writeFile(join(input.outputDirectory, 'release-blockers.json'), `${JSON.stringify({ releaseId, blockers }, null, 2)}\n`, 'utf8');
  await writeFile(join(input.outputDirectory, 'checksums.sha256'), `${artifacts.map((artifact) => `${artifact.sha256}  ${artifact.path}`).join('\n')}\n`, 'utf8');
  return manifest;
}

async function addArtifact(artifacts: ReleaseArtifact[], root: string, source: string, destination: string, role: ReleaseArtifact['role'], allowedForEmbedding: boolean): Promise<void> {
  try {
    await stat(source);
  } catch {
    return;
  }
  await mkdir(dirname(destination), { recursive: true });
  if (source !== destination) await copyFile(source, destination);
  const data = await readFile(destination);
  artifacts.push({ name: basename(destination), path: relative(root, destination).split(sep).join('/'), sha256: createHash('sha256').update(data).digest('hex'), bytes: data.byteLength, role, allowedForEmbedding });
}

function collectBlockers(approval: ApprovalReport, privacy: PrivacyReport, diagnostic: DiagnosticReport, extraction: ExtractionReport): string[] {
  const blockers: string[] = [];
  if (approval.pending > 0) blockers.push('approval-pending');
  if (approval.approved === 0) blockers.push('no-approved-corpus');
  if (approval.blocked > 0) blockers.push('approval-blocked-records');
  if (privacy.needsReview > 0) blockers.push('privacy-review-required');
  if (privacy.duplicateDocuments > 0) blockers.push('duplicate-review-required');
  if (privacy.versionNeedsReview > 0) blockers.push('version-review-required');
  if (extraction.missingAssets > 0 || extraction.ocrRequired > 0 || extraction.failed > 0) blockers.push('extraction-incomplete');
  if (diagnostic.notForEmbedding !== true) blockers.push('diagnostic-safety-marker-missing');
  return [...new Set(blockers)];
}

async function readJson<T>(path: string): Promise<T> {
  return JSON.parse(await readFile(path, 'utf8')) as T;
}

interface ApprovalReport { documentsSelected: number; approved: number; pending: number; rejected: number; blocked: number; }
interface PrivacyReport { needsReview: number; duplicateDocuments: number; versionNeedsReview: number; }
interface DiagnosticReport { chunksCreated: number; notForEmbedding: boolean; }
interface ExtractionReport { missingAssets: number; ocrRequired: number; failed: number; }

async function writeProvenanceArtifact(sourcePath: string, destination: string): Promise<void> {
  const source = await readFile(sourcePath, 'utf8');
  const lines = source.split(/\r?\n/).filter(Boolean).map((line) => JSON.parse(line) as { chunkId: string; documentId: string; sourceUrl: string; language: string; pageNumber: number; contentHash: string; normalizedTextHash: string; text: string; approvalStatus: string });
  await mkdir(dirname(destination), { recursive: true });
  const output = lines.map((chunk) => JSON.stringify({
    provenanceId: createHash('sha256').update(`provenance:${chunk.chunkId}`).digest('hex'),
    chunkId: chunk.chunkId,
    documentId: chunk.documentId,
    sourceUrl: chunk.sourceUrl,
    language: chunk.language,
    pageNumber: chunk.pageNumber,
    sourceSha256: chunk.contentHash,
    normalizedTextSha256: chunk.normalizedTextHash,
    chunkTextSha256: createHash('sha256').update(chunk.text).digest('hex'),
    approvalStatus: chunk.approvalStatus,
    notForEmbedding: true,
  })).join('\n');
  await writeFile(destination, `${output}${output ? '\n' : ''}`, 'utf8');
}

async function writeEvaluationTemplate(destination: string): Promise<void> {
  const categories = [
    ['finance', 'Doanh thu hoặc kết quả kinh doanh của một kỳ báo cáo là gì?'],
    ['disclosure', 'Công ty đã công bố thông tin nào trong kỳ này?'],
    ['governance', 'Ai đang giữ một vị trí quản trị cụ thể?'],
    ['shareholder', 'Thông tin đại hội đồng cổ đông hoặc cổ đông lớn là gì?'],
    ['annual-report', 'Báo cáo thường niên gần nhất đề cập những nội dung nào?'],
    ['history', 'Một mốc lịch sử của công ty được công bố như thế nào?'],
    ['bilingual-en', 'What financial or governance information is available in English?'],
    ['no-answer', 'Thông tin không tồn tại trong corpus thì chatbot có từ chối không?'],
    ['ambiguous-version', 'Khi có nhiều bản báo cáo, chatbot chọn đúng kỳ và phiên bản không?'],
    ['citation', 'Câu trả lời có trích dẫn đúng URL và trang nguồn không?'],
  ];
  await mkdir(dirname(destination), { recursive: true });
  const output = categories.map(([category, question], index) => JSON.stringify({ questionId: `template-${String(index + 1).padStart(3, '0')}`, question, language: category === 'bilingual-en' ? 'en' : 'vn', category, answerability: 'needs-human-gold', goldDocumentIds: [], goldChunkIds: [], acceptableSourceUrls: [], expectedAnswer: '', expectedAbstention: category === 'no-answer', reviewer: '', reviewedAt: '' })).join('\n');
  await writeFile(destination, `${output}\n`, 'utf8');
}

export async function validateReleasePackage(directory: string, options: { requireReady?: boolean } = {}): Promise<{ valid: boolean; issues: string[] }> {
  const manifest = await readJson<ReleaseManifest>(join(directory, 'release-manifest.json'));
  const issues: string[] = [];
  if (manifest.schemaVersion !== 'rag-release-v1') issues.push('schema-version-invalid');
  const artifactPaths = new Set<string>();
  for (const artifact of manifest.artifacts) {
    if (isAbsolute(artifact.path) || artifact.path.split('/').some((part) => part === '..')) issues.push(`artifact-path-invalid:${artifact.path}`);
    if (artifactPaths.has(artifact.path)) issues.push(`artifact-path-duplicate:${artifact.path}`);
    artifactPaths.add(artifact.path);
    const path = join(directory, artifact.path);
    try {
      const data = await readFile(path);
      const hash = createHash('sha256').update(data).digest('hex');
      if (data.byteLength !== artifact.bytes || hash !== artifact.sha256) issues.push(`artifact-integrity:${artifact.path}`);
    } catch {
      issues.push(`artifact-missing:${artifact.path}`);
    }
  }
  if (manifest.releaseStatus === 'ready' && !manifest.embeddingAllowed) issues.push('ready-release-embedding-disabled');
  if (manifest.releaseStatus === 'blocked' && manifest.embeddingAllowed) issues.push('blocked-release-embedding-enabled');
  if (manifest.releaseStatus === 'ready' && (manifest.blockers.length > 0 || manifest.counts.approved === 0 || manifest.counts.pending > 0)) issues.push('ready-release-gate-inconsistent');
  if (manifest.releaseStatus === 'blocked' && manifest.blockers.length === 0) issues.push('blocked-release-without-blockers');
  if (options.requireReady && manifest.releaseStatus !== 'ready') issues.push('release-not-ready');
  try {
    const checksumLines = (await readFile(join(directory, 'checksums.sha256'), 'utf8')).split(/\r?\n/).filter(Boolean);
    const expected = new Map<string, string>();
    for (const line of checksumLines) {
      const match = /^(\w{64})  (.+)$/u.exec(line);
      if (!match || expected.has(match[2])) issues.push('checksums-format-or-duplicate');
      else expected.set(match[2], match[1]);
    }
    for (const artifact of manifest.artifacts) {
      if (expected.get(artifact.path) !== artifact.sha256) issues.push(`checksum-mismatch:${artifact.path}`);
    }
    for (const path of expected.keys()) if (!artifactPaths.has(path)) issues.push(`checksum-extra:${path}`);
    if (expected.size !== artifactPaths.size) issues.push('checksums-artifact-set-mismatch');
  } catch {
    issues.push('checksums-file-missing');
  }
  await validateReleaseCounts(directory, manifest, issues);
  return { valid: issues.length === 0, issues };
}

async function validateReleaseCounts(directory: string, manifest: ReleaseManifest, issues: string[]): Promise<void> {
  const approvedCorpus = manifest.artifacts.find((artifact) => artifact.path === 'approved/approved-corpus.jsonl');
  const approvedChunks = manifest.artifacts.find((artifact) => artifact.path === 'approved/approved-chunks.jsonl');
  if (manifest.releaseStatus === 'ready' && (!approvedCorpus || !approvedChunks)) {
    issues.push('ready-release-approved-artifacts-missing');
    return;
  }
  if (approvedCorpus) {
    try {
      const count = (await readFile(join(directory, approvedCorpus.path), 'utf8')).split(/\r?\n/).filter(Boolean).length;
      if (count !== manifest.counts.approved) issues.push('approved-document-count-mismatch');
    } catch { issues.push('approved-corpus-unreadable'); }
  }
  if (manifest.releaseStatus === 'ready' && approvedChunks) {
    try {
      if ((await readFile(join(directory, approvedChunks.path), 'utf8')).split(/\r?\n/).filter(Boolean).length === 0) issues.push('approved-chunks-empty');
    } catch { issues.push('approved-chunks-unreadable'); }
  }
}
