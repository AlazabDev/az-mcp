import { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { getDataDir } from '../utils/dataDir.js';
import { AlazabError } from './errors.js';

/** A small owner-only JSON file: atomic writes, one read-modify-write cycle at a time. */
export const createJsonStore = <T extends object>(fileName: string, createEmpty: () => T) => {
  const filePath = (): string => path.join(getDataDir(), fileName);
  let queue: Promise<unknown> = Promise.resolve();

  const read = async (): Promise<T> => {
    try {
      return JSON.parse(await fs.readFile(filePath(), 'utf8')) as T;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return createEmpty();
      // Never continue with an empty file: the next write would destroy the real one.
      throw new AlazabError(`${fileName} cannot be read; check the data folder`, 500);
    }
  };

  const write = async (data: T): Promise<void> => {
    const target = filePath();
    const temporary = `${target}.${randomUUID()}.tmp`;
    await fs.mkdir(path.dirname(target), { recursive: true });
    try {
      await fs.writeFile(temporary, JSON.stringify(data, null, 2), { mode: 0o600, flag: 'wx' });
      await fs.rename(temporary, target);
    } finally {
      await fs.rm(temporary, { force: true });
    }
  };

  const update = <R>(change: (data: T) => Promise<R> | R): Promise<R> => {
    const run = queue.then(async () => {
      const data = await read();
      const result = await change(data);
      await write(data);
      return result;
    });
    queue = run.catch(() => undefined);
    return run;
  };

  return { read, update };
};
