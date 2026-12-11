import type { ExtractedDocument } from '../extraction/extraction.types.js';
import type { ProvenanceStatus, VersionStatus } from '../quality/document-metadata.js';

export type PrivacyStatus = 'clear' | 'needs-review';
export type ApprovalStatus = 'pending-review' | 'approved' | 'rejected';
export type QualityStatus = 'ready-for-review' | 'blocked';

export interface SensitiveFinding {
  type: string;
  severity: 'medium' | 'high';
  start: number;
  end: number;
  redact: boolean;
}

export interface RedactionAudit {
  type: string;
  count: number;
}

export interface PrivacyReviewedDocument extends Omit<ExtractedDocument, 'text'> {
  text: string;
  originalContentHash: string;
  normalizedTextHash: string;
  privacyStatus: PrivacyStatus;
  approvalStatus: ApprovalStatus;
  qualityStatus: QualityStatus;
  sensitivityFlags: string[];
  redactions: RedactionAudit[];
  duplicateGroupId: string;
  duplicateOf?: string;
  reportingPeriodCandidates: string[];
  versionLabel: 'original-or-unknown' | 'correction-or-revision';
  versionStatus: VersionStatus;
  provenanceStatus: ProvenanceStatus;
  ragEligible: false;
}

export interface PrivacyReviewReport {
  documentsSelected: number;
  documentsReadyForReview: number;
  needsReview: number;
  blocked: number;
  uniqueNormalizedDocuments: number;
  duplicateDocuments: number;
  redactedDocuments: number;
  approvalPending: number;
  versionNeedsReview: number;
  provenanceIncomplete: number;
  flags: Record<string, number>;
}
