import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { SensitivityDetector } from '../src/privacy/sensitivity-detector.js';
import { redactSensitiveText } from '../src/privacy/redactor.js';
import { reviewExtractionDirectory } from '../src/privacy/privacy-review.js';

describe('SensitivityDetector', () => {
  it('flags and redacts contact and account identifiers while retaining review-only disclosures', () => {
    const text = 'Liên hệ: person@example.com, 0912 345 678. Số tài khoản: 123456789. Giao dịch với người nội bộ.';
    const findings = new SensitivityDetector().detect(text);
    const result = redactSensitiveText(text, findings);

    expect(findings.map((finding) => finding.type)).toEqual(expect.arrayContaining(['email', 'phone', 'bank-account', 'internal-person-or-shareholder-disclosure']));
    expect(result.text).not.toContain('person@example.com');
    expect(result.text).not.toContain('0912 345 678');
    expect(result.text).toContain('Giao dịch với người nội bộ');
    expect(result.audit).toEqual(expect.arrayContaining([{ type: 'bank-account', count: 1 }]));
  });

  it('does not flag ordinary financial numbers as government IDs', () => {
    const findings = new SensitivityDetector().detect('Doanh thu năm 2024 đạt 123456789 đồng.');

    expect(findings).toEqual([]);
  });

  it('keeps approval pending and records same-language normalized duplicates', async () => {
    const root = await mkdtemp(join(tmpdir(), 'ir-privacy-'));
    try {
      const extraction = join(root, 'extraction');
      const output = join(root, 'output');
      const documents = [
        { documentId: 'a', sourceUrl: 'https://ir.bluemarq.com/a', language: 'vn', status: 'extracted', extractionMethod: 'html', pageCount: 1, pages: [{ pageNumber: 1, text: 'Nội dung công bố person@example.com' }], text: 'Nội dung công bố person@example.com', contentHash: 'a', warnings: [] },
        { documentId: 'b', sourceUrl: 'https://ir.bluemarq.com/b', language: 'vn', status: 'ocr-required', extractionMethod: 'pdf-text', pageCount: 1, pages: [], text: 'Nội dung   công bố person@example.com', contentHash: 'b', warnings: ['no-extractable-text'] },
      ];
      await mkdir(extraction, { recursive: true });
      await writeFile(join(extraction, 'extracted-documents.jsonl'), `${documents.map((document) => JSON.stringify(document)).join('\n')}\n`, 'utf8');

      const report = await reviewExtractionDirectory({ extractionDirectory: extraction, outputDirectory: output });
      const reviewed = (await readFile(join(output, 'privacy-reviewed-documents.jsonl'), 'utf8')).trim().split('\n').map((line) => JSON.parse(line));

      expect(report.documentsSelected).toBe(2);
      expect(report.uniqueNormalizedDocuments).toBe(1);
      expect(report.duplicateDocuments).toBe(1);
      expect(report.blocked).toBe(1);
      expect(reviewed.every((document) => document.approvalStatus === 'pending-review' && document.ragEligible === false)).toBe(true);
      expect(reviewed[1].duplicateOf).toBe('a');
      expect(reviewed[0].provenanceStatus).toBe('complete');
      expect(reviewed[0].versionStatus).toBe('candidate');
      expect(reviewed[0].pages[0].text).not.toContain('person@example.com');
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});
