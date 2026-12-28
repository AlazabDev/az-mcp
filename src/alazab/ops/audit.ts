import fs from 'node:fs/promises';
import path from 'node:path';
import { getOpsDir } from './ssh.js';

export interface AuditRecord {
  at: string;
  /** Who asked, or for approvals and settings the administrator who decided. */
  actor: string;
  server: string;
  event: string;
  detail: string;
  outcome: string;
  requestId?: string;
}

const auditDir = () => path.join(getOpsDir(), 'audit');

/** One JSON line per event, one file per month. Nothing in the hub edits or deletes these files. */
export const audit = async (record: Omit<AuditRecord, 'at'>): Promise<void> => {
  const at = new Date().toISOString();
  await fs.mkdir(auditDir(), { recursive: true, mode: 0o700 });
  await fs.appendFile(
    path.join(auditDir(), `${at.slice(0, 7)}.jsonl`),
    `${JSON.stringify({ at, ...record, outcome: record.outcome.slice(0, 500) })}\n`,
    { mode: 0o600 },
  );
};

export const readAudit = async (limit = 100, server?: string): Promise<AuditRecord[]> => {
  const files = await fs.readdir(auditDir()).catch(() => [] as string[]);
  const records: AuditRecord[] = [];
  for (const file of files
    .filter((name) => /^\d{4}-\d{2}\.jsonl$/.test(name))
    .sort()
    .reverse()) {
    const lines = (await fs.readFile(path.join(auditDir(), file), 'utf8')).split('\n').reverse();
    for (const line of lines) {
      if (!line) continue;
      try {
        const record = JSON.parse(line) as AuditRecord;
        if (!server || record.server === server) records.push(record);
      } catch {
        // A line cut by a crash must not hide the rest of the log.
      }
      if (records.length >= limit) return records;
    }
  }
  return records;
};
