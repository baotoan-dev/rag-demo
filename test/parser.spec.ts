import { describe, expect, it } from 'vitest';
import { SourceFragmentParser } from '../src/parser/source-fragment.parser.js';

describe('SourceFragmentParser', () => {
  it('extracts report metadata and direct document links from a table fragment', () => {
    const html = `
      <tr value1="2026" value2="q3">
        <th><a target="_blank" href="https://ir.bluemarq.com/uploads/topics/report%20q3.pdf">Báo cáo hợp nhất Quý III năm 2026</a></th>
        <td>30/10/2026</td>
        <td> Báo cáo tài chính </td>
      </tr>`;

    const [record] = new SourceFragmentParser().parse({
      html,
      sourceKind: 'bctc',
      lang: 'vn',
      year: 2026,
    });

    expect(record.title).toContain('Quý III');
    expect(record.year).toBe(2026);
    expect(record.quarter).toBe('q3');
    expect(record.reportType).toBe('Báo cáo tài chính');
    expect(record.fileUrls).toEqual(['https://ir.bluemarq.com/uploads/topics/report%20q3.pdf']);
  });

  it('returns no records for an empty fragment', () => {
    expect(new SourceFragmentParser().parse({
      html: '',
      sourceKind: 'bctc',
      lang: 'vn',
      year: 2026,
    })).toEqual([]);
  });

  it('extracts document entries from non-table category fragments', () => {
    const [record] = new SourceFragmentParser().parse({
      html: '<div class="search-element"><a href="https://ir.bluemarq.com/uploads/topics/decision.pdf">Nghị quyết HĐQT</a><span>18/06/2026</span></div>',
      sourceKind: 'quantri',
      lang: 'vn',
      year: 2026,
    });

    expect(record.title).toBe('Nghị quyết HĐQT');
    expect(record.fileUrls).toEqual(['https://ir.bluemarq.com/uploads/topics/decision.pdf']);
  });

  it('ignores category heading rows that contain no detail or file link', () => {
    expect(new SourceFragmentParser().parse({
      html: '<tr><td>Báo Cáo Tài Chính</td><td></td></tr>',
      sourceKind: 'kinhdoanh',
      lang: 'vn',
      year: 2026,
    })).toEqual([]);
  });
});
