import * as cheerio from 'cheerio';
import { ParsedDocument, ParseFragmentInput } from './parser.types.js';

export class SourceFragmentParser {
  parse(input: ParseFragmentInput): ParsedDocument[] {
    if (!input.html.trim()) return [];

    const $ = cheerio.load(`<table><tbody>${input.html}</tbody></table>`);
    const records: ParsedDocument[] = [];

    const containers = $('tr').length > 0 ? $('tr') : $('div.search-element, div.vanban-cbttbt');
    containers.each((_, row) => {
      const element = $(row);
      const links = element.find('a[href]').map((__, link) => $(link).attr('href')).get()
        .filter((href): href is string => Boolean(href));
      const title = element.find('a[href]').first().text().replace(/\s+/g, ' ').trim()
        || element.find('th,td').first().text().replace(/\s+/g, ' ').trim();
      if (!title && links.length === 0) return;

      const cells = element.find('th,td,span').map((__, cell) => $(cell).text().replace(/\s+/g, ' ').trim()).get();
      const quarter = element.attr('value2') || undefined;
      const detailUrl = links.find((url) => !url.includes('/uploads/'));
      const fileUrls = links.filter((url) => url.includes('/uploads/'));
      if (fileUrls.length === 0 && !detailUrl) return;
      const sourceDate = cells.find((cell) => /\d{1,2}\/\d{1,2}\/\d{4}/.test(cell));
      const reportType = cells.slice(1).find((cell) => cell && cell !== sourceDate);

      records.push({
        title,
        detailUrl,
        fileUrls: [...new Set(fileUrls)],
        category: input.sourceKind,
        reportType,
        year: Number(element.attr('value1')) || input.year,
        quarter,
        sourceDate,
        language: input.lang,
        rawMetadata: {
          cells: JSON.stringify(cells),
          value1: element.attr('value1') || '',
          value2: element.attr('value2') || '',
        },
      });
    });

    return records;
  }
}
