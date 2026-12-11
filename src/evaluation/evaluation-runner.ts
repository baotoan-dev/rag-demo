import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

export interface EvaluationReport {
  schemaVersion: 'rag-evaluation-report-v1';
  releaseId: string;
  status: 'not-ready' | 'ready';
  retrievalEvaluationStatus: 'not-ready' | 'ready';
  questionsSelected: number;
  questionsWithHumanGold: number;
  reason?: string;
  metrics?: { recallAtK: number; meanReciprocalRank: number };
}

interface EvaluationQuestion {
  answerability?: string;
  expectedAnswer?: string;
  goldDocumentIds?: string[];
  goldChunkIds?: string[];
  reviewer?: string;
  reviewedAt?: string;
}

interface EvaluationInput {
  releaseId: string;
  releaseStatus: string;
}

export async function evaluateReleaseQuestions(input: { releaseDirectory: string; outputDirectory: string; questionsPath?: string }): Promise<EvaluationReport> {
  const manifest = JSON.parse(await readFile(join(input.releaseDirectory, 'release-manifest.json'), 'utf8')) as EvaluationInput;
  const questionsFile = input.questionsPath ?? join(input.releaseDirectory, 'evaluation', 'questions.template.jsonl');
  const questions = (await readFile(questionsFile, 'utf8')).split(/\r?\n/).filter(Boolean).map((line) => JSON.parse(line) as EvaluationQuestion);
  const questionsWithHumanGold = questions.filter(hasHumanGold).length;
  const hasCompleteGold = questions.length > 0 && questionsWithHumanGold === questions.length;
  const reason = manifest.releaseStatus !== 'ready'
    ? 'release is not ready'
    : !hasCompleteGold
      ? 'human gold answers and source labels are required before evaluation metrics are computed'
      : 'retrieval runner is not implemented; metrics remain intentionally unavailable';
  const report: EvaluationReport = {
    schemaVersion: 'rag-evaluation-report-v1', releaseId: manifest.releaseId, status: 'not-ready', retrievalEvaluationStatus: 'not-ready',
    questionsSelected: questions.length, questionsWithHumanGold, reason,
  };
  await mkdir(input.outputDirectory, { recursive: true });
  await writeFile(join(input.outputDirectory, 'evaluation-report.json'), `${JSON.stringify(report, null, 2)}\n`, 'utf8');
  return report;
}

function hasHumanGold(question: EvaluationQuestion): boolean {
  return question.answerability !== 'needs-human-gold' && Boolean(question.expectedAnswer?.trim()) && Boolean(question.reviewer?.trim()) && Boolean(question.reviewedAt?.trim()) && ((question.goldDocumentIds?.length ?? 0) > 0 || (question.goldChunkIds?.length ?? 0) > 0);
}
