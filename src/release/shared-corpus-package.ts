import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

export interface SharedCorpusManifest {
  schemaVersion: 'shared-chatbot-corpus-v1';
  status: 'rag-ready-candidate';
  productionUseAllowed: false;
  sourcePages: number;
  sourceAssetReferences: number;
  processedDocuments: number;
  ragChunks: number;
  finetuneQa: 0;
  rawStoragePointer: string;
  artifacts: string[];
  notes: string[];
}

export async function buildSharedCorpusPackage(input: { sourceDirectory: string; processedDirectory: string; ragDirectory: string; outputDirectory: string }): Promise<SharedCorpusManifest> {
  const sourcePagesPath = join(input.sourceDirectory, 'pages.jsonl');
  const sourceAssetsPath = join(input.sourceDirectory, 'asset-manifest.jsonl');
  const processedDocumentsPath = join(input.processedDirectory, 'privacy-reviewed-documents.jsonl');
  const processedAuditPath = join(input.processedDirectory, 'privacy-audit.jsonl');
  const ragChunksPath = join(input.ragDirectory, 'unreviewed-chunks.jsonl');
  await mkdir(join(input.outputDirectory, 'source'), { recursive: true });
  await mkdir(join(input.outputDirectory, 'processed'), { recursive: true });
  await mkdir(join(input.outputDirectory, 'rag'), { recursive: true });
  await mkdir(join(input.outputDirectory, 'finetune'), { recursive: true });
  await mkdir(join(input.outputDirectory, 'manifests'), { recursive: true });
  await copyFile(sourcePagesPath, join(input.outputDirectory, 'source', 'pages.jsonl'));
  await copyFile(sourceAssetsPath, join(input.outputDirectory, 'source', 'asset-manifest.jsonl'));
  await copyFile(processedDocumentsPath, join(input.outputDirectory, 'processed', 'documents.jsonl'));
  await copyFile(processedAuditPath, join(input.outputDirectory, 'processed', 'privacy-audit.jsonl'));
  await copyFile(ragChunksPath, join(input.outputDirectory, 'rag', 'chunks.jsonl'));
  await writeFile(join(input.outputDirectory, 'source', 'storage-pointer.json'), `${JSON.stringify({ rawRoot: input.sourceDirectory, rawHtmlDirectory: join(input.sourceDirectory, 'raw-html'), rawAssetDirectory: join(input.sourceDirectory, 'assets'), note: 'Raw binaries are referenced, not duplicated into the chatbot text package.' }, null, 2)}\n`, 'utf8');

  const questions = [
    { questionId: 'qa-001', question: '', answer: '', sourceDocumentId: '', sourceChunkId: '', status: 'not-ready', reason: 'human-authored-answer-required' },
  ];
  await writeFile(join(input.outputDirectory, 'finetune', 'qa.template.jsonl'), `${questions.map((question) => JSON.stringify(question)).join('\n')}\n`, 'utf8');
  const sourcePages = await countLines(sourcePagesPath);
  const sourceAssetReferences = await countLines(sourceAssetsPath);
  const processedDocuments = await countLines(processedDocumentsPath);
  const ragChunks = await countLines(ragChunksPath);
  const manifest: SharedCorpusManifest = {
    schemaVersion: 'shared-chatbot-corpus-v1', status: 'rag-ready-candidate', productionUseAllowed: false,
    sourcePages, sourceAssetReferences, processedDocuments, ragChunks, finetuneQa: 0, rawStoragePointer: 'source/storage-pointer.json',
    artifacts: ['source/pages.jsonl', 'source/asset-manifest.jsonl', 'source/storage-pointer.json', 'processed/documents.jsonl', 'processed/privacy-audit.jsonl', 'rag/chunks.jsonl', 'finetune/qa.template.jsonl', 'manifests/corpus-manifest.json'],
    notes: ['RAG chunks and fine-tune QA are separate datasets', 'QA template is not a training dataset until human answers and source links are supplied', 'OCR/approval gaps remain represented in document and chunk metadata'],
  };
  await writeFile(join(input.outputDirectory, 'manifests', 'corpus-manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
  return manifest;
}

async function countLines(path: string): Promise<number> {
  return (await readFile(path, 'utf8')).split(/\r?\n/).filter(Boolean).length;
}
