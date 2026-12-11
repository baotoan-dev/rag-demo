import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { PrivacyReviewedDocument } from './privacy.types.js';

export type ApprovalDecisionValue = 'approved' | 'rejected' | 'blocked' | 'pending';
export type PrivacyDisposition = 'clear' | 'redacted-approved';

export interface ApprovalDecision {
  documentId: string;
  decision: ApprovalDecisionValue;
  reviewer?: string;
  reviewedAt?: string;
  policyVersion?: string;
  reason?: string;
  privacyDisposition?: PrivacyDisposition;
}

export interface ApprovalReport {
  documentsSelected: number;
  decisionsApplied: number;
  approved: number;
  rejected: number;
  blocked: number;
  pending: number;
  approvalFailures: Record<string, number>;
}

export async function writeApprovalTemplate(inputDirectory: string, outputDirectory: string): Promise<number> {
  const documents = await readDocuments(inputDirectory);
  await mkdir(outputDirectory, { recursive: true });
  const template = documents.map((document) => JSON.stringify({
    documentId: document.documentId,
    decision: 'pending',
    reviewer: '',
    reviewedAt: '',
    policyVersion: 'privacy-policy-v1',
    reason: '',
    privacyDisposition: document.privacyStatus === 'clear' ? 'clear' : 'redacted-approved',
  })).join('\n');
  await writeFile(join(outputDirectory, 'approval-decisions.template.jsonl'), `${template}${template ? '\n' : ''}`, 'utf8');
  return documents.length;
}

export async function applyApprovalDecisions(inputDirectory: string, decisionsPath: string, outputDirectory: string): Promise<ApprovalReport> {
  const documents = await readDocuments(inputDirectory);
  const decisions = await readJsonLines<ApprovalDecision>(decisionsPath);
  validateDecisions(decisions, documents);
  const decisionByDocument = new Map(decisions.map((decision) => [decision.documentId, decision]));
  const approvedOutput: string[] = [];
  const ledgerOutput: string[] = [];
  const report: ApprovalReport = { documentsSelected: documents.length, decisionsApplied: 0, approved: 0, rejected: 0, blocked: 0, pending: 0, approvalFailures: {} };

  for (const document of documents) {
    const decision = decisionByDocument.get(document.documentId);
    if (!decision || decision.decision === 'pending') {
      report.pending += 1;
      ledgerOutput.push(JSON.stringify({ documentId: document.documentId, sourceUrl: document.sourceUrl, decision: 'pending', gateFailures: ['review-decision-missing'] }));
      continue;
    }
    report.decisionsApplied += 1;
    const gateFailures = decision.decision === 'approved' ? approvalGateFailures(document, decision) : [];
    const finalDecision = decision.decision === 'approved' && gateFailures.length > 0 ? 'blocked' : decision.decision;
    for (const failure of gateFailures) report.approvalFailures[failure] = (report.approvalFailures[failure] ?? 0) + 1;
    if (finalDecision === 'approved') {
      report.approved += 1;
      approvedOutput.push(JSON.stringify({ ...document, approvalStatus: 'approved', ragEligible: true, approvedBy: decision.reviewer, approvedAt: decision.reviewedAt, policyVersion: decision.policyVersion, privacyDisposition: decision.privacyDisposition }));
    } else if (finalDecision === 'rejected') report.rejected += 1;
    else report.blocked += 1;
    ledgerOutput.push(JSON.stringify({ documentId: document.documentId, sourceUrl: document.sourceUrl, decision: finalDecision, reviewer: decision.reviewer, reviewedAt: decision.reviewedAt, policyVersion: decision.policyVersion, reason: decision.reason, privacyDisposition: decision.privacyDisposition, gateFailures }));
  }

  await mkdir(outputDirectory, { recursive: true });
  await writeFile(join(outputDirectory, 'approved-corpus.jsonl'), approvedOutput.length ? `${approvedOutput.join('\n')}\n` : '', 'utf8');
  await writeFile(join(outputDirectory, 'approval-ledger.jsonl'), ledgerOutput.length ? `${ledgerOutput.join('\n')}\n` : '', 'utf8');
  await writeFile(join(outputDirectory, 'approval-report.json'), `${JSON.stringify(report, null, 2)}\n`, 'utf8');
  return report;
}

export async function bulkApprove(inputDirectory: string, outputDirectory: string, options: { reviewer: string; reason: string; reviewedAt?: string; policyVersion?: string }): Promise<ApprovalReport> {
  if (!options.reviewer.trim() || !options.reason.trim()) throw new Error('Bulk approval requires reviewer and reason');
  const documents = await readDocuments(inputDirectory);
  const reviewedAt = options.reviewedAt ?? new Date().toISOString();
  const policyVersion = options.policyVersion ?? 'privacy-policy-v1';
  const decisions = documents.map((document): ApprovalDecision => ({
    documentId: document.documentId,
    decision: 'approved',
    reviewer: options.reviewer,
    reviewedAt,
    policyVersion,
    reason: options.reason,
    privacyDisposition: document.privacyStatus === 'clear' ? 'clear' : 'redacted-approved',
  }));
  await mkdir(outputDirectory, { recursive: true });
  const decisionsPath = join(outputDirectory, 'approval-decisions.jsonl');
  await writeFile(decisionsPath, `${decisions.map((decision) => JSON.stringify(decision)).join('\n')}\n`, 'utf8');
  return applyApprovalDecisions(inputDirectory, decisionsPath, outputDirectory);
}

function approvalGateFailures(document: PrivacyReviewedDocument, decision: ApprovalDecision): string[] {
  const failures: string[] = [];
  if (!decision.reviewer || !decision.reviewedAt || !decision.policyVersion || !decision.reason) failures.push('approval-audit-fields-missing');
  if (decision.reviewedAt && Number.isNaN(Date.parse(decision.reviewedAt))) failures.push('reviewed-at-invalid');
  if (document.privacyStatus === 'needs-review' && !decision.privacyDisposition) failures.push('privacy-disposition-missing');
  if (document.status !== 'extracted' || document.qualityStatus !== 'ready-for-review') failures.push('quality-not-ready');
  if (document.privacyStatus === 'needs-review' && !(decision.privacyDisposition === 'redacted-approved' && document.redactions.length > 0)) failures.push('privacy-not-approved');
  if (document.duplicateOf) failures.push('duplicate-not-canonical');
  if (document.versionStatus === 'needs-review') failures.push('version-not-resolved');
  if (document.provenanceStatus !== 'complete') failures.push('provenance-incomplete');
  if (document.languageStatus === 'mixed-needs-review') failures.push('language-not-separated');
  return failures;
}

function validateDecisions(decisions: ApprovalDecision[], documents: PrivacyReviewedDocument[]): void {
  const knownIds = new Set(documents.map((document) => document.documentId));
  const seen = new Set<string>();
  for (const decision of decisions) {
    if (!decision.documentId || seen.has(decision.documentId)) throw new Error(`Duplicate approval decision: ${decision.documentId || '<missing>'}`);
    seen.add(decision.documentId);
    if (!knownIds.has(decision.documentId)) throw new Error(`Approval decision references unknown document: ${decision.documentId}`);
    if (!['approved', 'rejected', 'blocked', 'pending'].includes(decision.decision)) throw new Error(`Invalid approval decision: ${decision.documentId}`);
    if (decision.decision !== 'pending' && (!decision.reviewer || !decision.reviewedAt || !decision.policyVersion || !decision.reason)) throw new Error(`Incomplete approval audit fields: ${decision.documentId}`);
    if (decision.reviewedAt && Number.isNaN(Date.parse(decision.reviewedAt))) throw new Error(`Invalid reviewedAt: ${decision.documentId}`);
  }
}

async function readDocuments(directory: string): Promise<PrivacyReviewedDocument[]> {
  return readJsonLines<PrivacyReviewedDocument>(join(directory, 'privacy-reviewed-documents.jsonl'));
}

async function readJsonLines<T>(path: string): Promise<T[]> {
  const content = await readFile(path, 'utf8');
  return content.split(/\r?\n/).filter(Boolean).map((line) => JSON.parse(line) as T);
}
