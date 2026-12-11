import type { SensitiveFinding } from './privacy.types.js';

const emailPattern = /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/giu;
const phonePattern = /(?<!\d)(?:\+?84|0)[ .-]?(?:3|5|7|8|9)(?:[ .-]?\d){8}(?!\d)/gu;
const identityContextPattern = /(?:CMND|CCCD|căn cước|hộ chiếu|passport)[^\n.;]{0,50}?\b\d{8,12}\b/giu;
const accountContextPattern = /(?:số tài khoản|tài khoản ngân hàng|bank account|account number)[^\n.;]{0,50}?\b\d{6,20}\b/giu;
const reviewOnlyPatterns: Array<{ type: string; pattern: RegExp; severity: 'medium' | 'high' }> = [
  { type: 'signature-disclosure', pattern: /(?:chữ ký|ký tên|signature|signed by)/giu, severity: 'medium' },
  { type: 'address-disclosure', pattern: /(?:địa chỉ thường trú|địa chỉ cư trú|residential address|home address)/giu, severity: 'medium' },
  { type: 'internal-person-or-shareholder-disclosure', pattern: /(?:người nội bộ|giao dịch với người có liên quan|related party|insider|major shareholder|cổ đông lớn)/giu, severity: 'high' },
];

export class SensitivityDetector {
  detect(text: string): SensitiveFinding[] {
    const findings: SensitiveFinding[] = [];
    addMatches(findings, text, emailPattern, 'email', 'medium', true);
    addMatches(findings, text, phonePattern, 'phone', 'medium', true);
    addContextNumberMatches(findings, text, identityContextPattern, 'government-id', 'high');
    addContextNumberMatches(findings, text, accountContextPattern, 'bank-account', 'high');
    for (const item of reviewOnlyPatterns) addMatches(findings, text, item.pattern, item.type, item.severity, false);

    const unique = new Map<string, SensitiveFinding>();
    for (const finding of findings) unique.set(`${finding.start}:${finding.end}:${finding.type}`, finding);
    return [...unique.values()].sort((left, right) => left.start - right.start || left.end - right.end);
  }
}

function addMatches(findings: SensitiveFinding[], text: string, pattern: RegExp, type: string, severity: SensitiveFinding['severity'], redact: boolean): void {
  pattern.lastIndex = 0;
  for (const match of text.matchAll(pattern)) {
    if (match.index === undefined) continue;
    findings.push({ type, severity, start: match.index, end: match.index + match[0].length, redact });
  }
}

function addContextNumberMatches(findings: SensitiveFinding[], text: string, pattern: RegExp, type: string, severity: SensitiveFinding['severity']): void {
  pattern.lastIndex = 0;
  for (const match of text.matchAll(pattern)) {
    if (match.index === undefined) continue;
    const digits = /\d{6,20}/.exec(match[0]);
    if (!digits || digits.index === undefined) continue;
    const start = match.index + digits.index;
    findings.push({ type, severity, start, end: start + digits[0].length, redact: true });
  }
}
