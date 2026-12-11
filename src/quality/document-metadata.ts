import type { ExtractedDocument } from '../extraction/extraction.types.js';

export type VersionStatus = 'candidate' | 'needs-review';
export type ProvenanceStatus = 'complete' | 'incomplete';

export interface DocumentMetadataClassification {
  reportingPeriodCandidates: string[];
  versionLabel: 'original-or-unknown' | 'correction-or-revision';
  versionStatus: VersionStatus;
  provenanceStatus: ProvenanceStatus;
}

const correctionPattern = /(?:đính chính|sửa đổi|bổ sung|thay thế|amend(?:ed|ment)?|restate(?:d|ment)?|revis(?:ed|ion)|correct(?:ed|ion)|supersed(?:ed|es))/iu;

export function classifyDocumentMetadata(document: ExtractedDocument, normalizedTextHash: string): DocumentMetadataClassification {
  const identityText = `${document.title ?? ''} ${document.sourceUrl}`;
  const identityYears = uniqueYears(identityText);
  const textYears = identityYears.length > 0 ? identityYears : uniqueYears(document.text.slice(0, 2000));
  const versionLabel = correctionPattern.test(identityText) || correctionPattern.test(document.text.slice(0, 2000)) ? 'correction-or-revision' : 'original-or-unknown';
  const provenanceStatus = document.sourceUrl && document.documentId && document.language && document.contentHash && normalizedTextHash ? 'complete' : 'incomplete';
  return {
    reportingPeriodCandidates: textYears,
    versionLabel,
    versionStatus: versionLabel === 'correction-or-revision' ? 'needs-review' : 'candidate',
    provenanceStatus,
  };
}

function uniqueYears(text: string): string[] {
  return [...new Set(text.match(/\b20\d{2}\b/gu) ?? [])].sort();
}
