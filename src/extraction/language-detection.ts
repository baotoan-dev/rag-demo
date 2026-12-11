export type ExtractedLanguageStatus = 'single' | 'mixed-needs-review';

const vietnameseMarkers = /\b(?:báo|cáo|công|ty|hội|đồng|quản|trị|doanh|nghiệp|tài|chính|năm|thông|tin|cổ|đông|nghị|quyết|hoạt|động)\b/giu;
const englishMarkers = /\b(?:the|and|of|to|in|for|company|report|board|financial|annual|shareholders|information|business|year|resolution|operations)\b/giu;

export function inferLanguageStatus(text: string, sourceLanguages: string[]): ExtractedLanguageStatus {
  if (sourceLanguages.length < 2) return 'single';
  const vietnameseScore = new Set(text.match(vietnameseMarkers)?.map((word) => word.toLocaleLowerCase()) ?? []).size;
  const englishScore = new Set(text.match(englishMarkers)?.map((word) => word.toLocaleLowerCase()) ?? []).size;
  return vietnameseScore >= 3 && englishScore >= 3 ? 'mixed-needs-review' : 'single';
}
