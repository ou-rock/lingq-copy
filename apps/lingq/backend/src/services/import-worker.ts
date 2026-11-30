import { parentPort, workerData } from 'node:worker_threads';
import Database from 'better-sqlite3';
import { registerCatalogFunctions } from '../db/lesson-catalog';
import { initializeTokenizer } from '../tokenizers/tokenizer-service';
import { createLessons, type ImportJob, type ImportReply } from './import-service';

async function run(job: ImportJob) {
  await initializeTokenizer(job.language);
  const nativeBinding = process.env.BETTER_SQLITE3_NATIVE_BINDING?.trim();
  const db = new Database(job.dbPath, { fileMustExist: true, ...(nativeBinding ? { nativeBinding } : {}) });
  try {
    db.pragma('foreign_keys = ON');
    registerCatalogFunctions(db);
    // The main connection already installed the schema and enabled WAL. Readers
    // retain their previous snapshot until all bounded lesson parts commit together.
    return createLessons(job.text, job.language, job.title, job.userId, job.metadata, db, job.receipt);
  } finally {
    db.close();
  }
}

const reply = (message: ImportReply) => parentPort!.postMessage(message);
void run(workerData).then(lessons => reply({ lessons }), error => reply({ error: String(error.message ?? error) }));
