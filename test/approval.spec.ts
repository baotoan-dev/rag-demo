import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { applyApprovalDecisions, bulkApprove, writeApprovalTemplate } from '../src/privacy/approval.js';

const document = {
  documentId: 'doc-1', sourceUrl: 'https://ir.bluemarq.com/doc-1', language: 'vn', status: 'extracted', extractionMethod: 'html', pageCount: 1,
  pages: [{ pageNumber: 1, text: 'Nội dung' }], text: 'Nội dung', contentHash: 'hash', warnings: [], sourceType: 'html', sourceLanguages: ['vn'], languageStatus: 'single',
  originalContentHash: 'hash', normalizedTextHash: 'normalized', privacyStatus: 'clear', approvalStatus: 'pending-review', qualityStatus: 'ready-for-review', sensitivityFlags: [], redactions: [], duplicateGroupId: 'vn:normalized',
  reportingPeriodCandidates: ['2024'], versionLabel: 'original-or-unknown', versionStatus: 'candidate', provenanceStatus: 'complete', ragEligible: false,
};

describe('approval workflow', () => {
  it('creates a template and keeps records pending until an auditable decision is supplied', async () => {
    const root = await mkdtemp(join(tmpdir(), 'ir-approval-'));
    try {
      const input = join(root, 'input');
      const output = join(root, 'output');
      await mkdir(input, { recursive: true });
      await writeFile(join(input, 'privacy-reviewed-documents.jsonl'), `${JSON.stringify(document)}\n`, 'utf8');
      expect(await writeApprovalTemplate(input, output)).toBe(1);
      const template = JSON.parse((await readFile(join(output, 'approval-decisions.template.jsonl'), 'utf8')).trim());
      expect(template.decision).toBe('pending');

      const decisions = join(root, 'decisions.jsonl');
      await writeFile(decisions, `${JSON.stringify({ documentId: 'doc-1', decision: 'approved', reviewer: 'tech-lead', reviewedAt: '2026-12-11T12:00:00Z', policyVersion: 'privacy-policy-v1', reason: 'Reviewed official public disclosure', privacyDisposition: 'clear' })}\n`, 'utf8');
      const report = await applyApprovalDecisions(input, decisions, output);
      expect(report.approved).toBe(1);
      expect(JSON.parse((await readFile(join(output, 'approved-corpus.jsonl'), 'utf8')).trim()).ragEligible).toBe(true);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('fails closed for an unknown document decision', async () => {
    const root = await mkdtemp(join(tmpdir(), 'ir-approval-invalid-'));
    try {
      const input = join(root, 'input');
      await mkdir(input, { recursive: true });
      await writeFile(join(input, 'privacy-reviewed-documents.jsonl'), `${JSON.stringify(document)}\n`, 'utf8');
      const decisions = join(root, 'decisions.jsonl');
      await writeFile(decisions, `${JSON.stringify({ documentId: 'unknown', decision: 'approved', reviewer: 'reviewer', reviewedAt: '2026-12-11T12:00:00Z', policyVersion: 'privacy-policy-v1', reason: 'test' })}\n`, 'utf8');

      await expect(applyApprovalDecisions(input, decisions, join(root, 'output'))).rejects.toThrow('unknown document');
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('bulk-approves with an audit trail while preserving quality gates', async () => {
    const root = await mkdtemp(join(tmpdir(), 'ir-approval-bulk-'));
    try {
      const input = join(root, 'input');
      const output = join(root, 'output');
      await mkdir(input, { recursive: true });
      await writeFile(join(input, 'privacy-reviewed-documents.jsonl'), `${JSON.stringify(document)}\n`, 'utf8');

      const report = await bulkApprove(input, output, { reviewer: 'product-owner', reason: 'PO bulk approval', reviewedAt: '2026-12-11T12:00:00Z' });
      expect(report.approved).toBe(1);
      expect(report.pending).toBe(0);
      const decision = JSON.parse((await readFile(join(output, 'approval-decisions.jsonl'), 'utf8')).trim());
      expect(decision.reviewer).toBe('product-owner');
      expect(decision.reason).toBe('PO bulk approval');
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});
