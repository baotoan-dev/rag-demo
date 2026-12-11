import { createHash } from 'node:crypto';
import { appendFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { SensitivityDetector } from './sensitivity-detector.js';
import { redactSensitiveText } from './redactor.js';
import type { ExtractedDocument } from '../extraction/extraction.types.js';
import type { PrivacyReviewReport, PrivacyReviewedDocument } from './privacy.types.js';
import { classifyDocumentMetadata } from '../quality/document-metadata.js';

export interface PrivacyReviewInput {
  extractionDirectory: string;
  outputDirectory: string;
}

export async function reviewExtractionDirectory(input: PrivacyReviewInput, detector = new SensitivityDetector()): Promise<PrivacyReviewReport> {
  const source = await readFile(join(input.extractionDirectory, 'extracted-documents.jsonl'), 'utf8');
  const documents = source.split(/\r?\n/).filter(Boolean).map((line) => JSON.parse(line) as ExtractedDocument);
  const output = join(input.outputDirectory, 'privacy-reviewed-documents.jsonl');
  const audit = join(input.outputDirectory, 'privacy-audit.jsonl');
  await mkdir(input.outputDirectory, { recursive: true });
  await writeFile(output, '', 'utf8');
  await writeFile(audit, '', 'utf8');

  const firstByGroup = new Map<string, string>();
  const report: PrivacyReviewReport = {
    documentsSelected: documents.length,
    documentsReadyForReview: 0,
    needsReview: 0,
    blocked: 0,
    uniqueNormalizedDocuments: 0,
    duplicateDocuments: 0,
    redactedDocuments: 0,
    approvalPending: documents.length,
    versionNeedsReview: 0,
    provenanceIncomplete: 0,
    flags: {},
  };

  for (const document of documents) {
    const normalizedTextHash = hash(normalizeForDeduplication(document.text));
    const hasExtractedText = document.text.trim().length > 0;
    const duplicateGroupId = hasExtractedText ? `${document.language}:${normalizedTextHash}` : `${document.language}:unresolved:${document.documentId}`;
    const duplicateOf = hasExtractedText ? firstByGroup.get(duplicateGroupId) : undefined;
    if (duplicateOf) report.duplicateDocuments += 1;
    else {
      firstByGroup.set(duplicateGroupId, document.documentId);
      report.uniqueNormalizedDocuments += 1;
    }

    const findings = detector.detect(document.text);
    const redacted = redactSensitiveText(document.text, findings);
    const redactedPages = document.pages.map((page) => ({
      ...page,
      text: redactSensitiveText(page.text, detector.detect(page.text)).text,
    }));
    const metadata = classifyDocumentMetadata(document, normalizedTextHash);
    const qualityStatus = document.status === 'extracted' && document.text.trim() ? 'ready-for-review' : 'blocked';
    const privacyStatus = findings.length > 0 ? 'needs-review' : 'clear';
    const reviewed: PrivacyReviewedDocument = {
      ...document,
      text: redacted.text,
      pages: redactedPages,
      originalContentHash: document.contentHash,
      normalizedTextHash,
      privacyStatus,
      approvalStatus: 'pending-review',
      qualityStatus,
      sensitivityFlags: [...new Set(findings.map((finding) => finding.type))].sort(),
      redactions: redacted.audit,
      duplicateGroupId,
      ...(duplicateOf ? { duplicateOf } : {}),
      ...metadata,
      ragEligible: false,
    };
    await appendFile(output, `${JSON.stringify(reviewed)}\n`, 'utf8');
    await appendFile(audit, `${JSON.stringify({
      documentId: reviewed.documentId,
      sourceUrl: reviewed.sourceUrl,
      privacyStatus,
      approvalStatus: reviewed.approvalStatus,
      qualityStatus,
      sensitivityFlags: reviewed.sensitivityFlags,
      redactions: reviewed.redactions,
      normalizedTextHash,
      duplicateGroupId,
      duplicateOf,
      reportingPeriodCandidates: reviewed.reportingPeriodCandidates,
      versionLabel: reviewed.versionLabel,
      versionStatus: reviewed.versionStatus,
      provenanceStatus: reviewed.provenanceStatus,
    })}\n`, 'utf8');

    if (qualityStatus === 'ready-for-review') report.documentsReadyForReview += 1;
    else report.blocked += 1;
    if (privacyStatus === 'needs-review') report.needsReview += 1;
    if (redacted.audit.length > 0) report.redactedDocuments += 1;
    if (metadata.versionStatus === 'needs-review') report.versionNeedsReview += 1;
    if (metadata.provenanceStatus === 'incomplete') report.provenanceIncomplete += 1;
    for (const flag of reviewed.sensitivityFlags) report.flags[flag] = (report.flags[flag] ?? 0) + 1;
  }

  await writeFile(join(input.outputDirectory, 'privacy-report.json'), `${JSON.stringify(report, null, 2)}\n`, 'utf8');
  return report;
}

function normalizeForDeduplication(text: string): string {
  return text.normalize('NFKC').toLocaleLowerCase().replace(/\s+/gu, ' ').trim();
}

function hash(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}
