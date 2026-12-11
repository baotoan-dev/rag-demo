import type { RedactionAudit, SensitiveFinding } from './privacy.types.js';

export interface RedactionResult {
  text: string;
  audit: RedactionAudit[];
}

export function redactSensitiveText(text: string, findings: SensitiveFinding[]): RedactionResult {
  const redactions = findings.filter((finding) => finding.redact).sort((left, right) => right.start - left.start);
  const auditCounts = new Map<string, number>();
  let result = text;
  let lastStart = Number.POSITIVE_INFINITY;
  for (const finding of redactions) {
    if (finding.end > lastStart) continue;
    result = `${result.slice(0, finding.start)}[${finding.type.toUpperCase()}_REDACTED]${result.slice(finding.end)}`;
    lastStart = finding.start;
    auditCounts.set(finding.type, (auditCounts.get(finding.type) ?? 0) + 1);
  }
  return {
    text: result,
    audit: [...auditCounts.entries()].sort(([left], [right]) => left.localeCompare(right)).map(([type, count]) => ({ type, count })),
  };
}
