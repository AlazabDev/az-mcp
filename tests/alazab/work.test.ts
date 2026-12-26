import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  createWorkItem,
  deleteWorkItem,
  getWorkItem,
  isAccessEnabled,
  listWorkItems,
  replyToWorkItem,
} from '../../src/alazab/work/store.js';
import { pagesAr, pagesEn } from '../../frontend/src/alazab/pages/locales.js';

beforeEach(() => {
  process.env.MCPHUB_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'work-'));
});
afterEach(() => {
  fs.rmSync(process.env.MCPHUB_DATA_DIR!, { recursive: true, force: true });
  delete process.env.MCPHUB_DATA_DIR;
});

describe('work board', () => {
  it('passes the turn between the assistant and the user', async () => {
    const item = await createWorkItem(
      { title: 'Deploy?', details: 'Ready', options: ['Yes', 'No'], by: 'user' },
      'assistant',
      'claude',
    );
    expect(item).toMatchObject({ id: 'W-1', status: 'waiting_user', options: ['Yes', 'No'] });
    // The author comes from the entry point, never from the input.
    expect(item.messages[0].by).toBe('assistant');
    const answered = await replyToWorkItem('W-1', { text: 'Yes' }, 'user', 'admin');
    expect(answered).toMatchObject({ status: 'waiting_assistant', options: [] });
    expect(answered.messages[1]).toMatchObject({ by: 'user', text: 'Yes' });
    await replyToWorkItem('W-1', { status: 'done' }, 'assistant', 'claude');
    expect((await getWorkItem('W-1')).messages).toHaveLength(2);
    expect(await listWorkItems({ status: 'done' })).toHaveLength(1);
  });

  it('gives a task from the user to the assistant and filters by project', async () => {
    await createWorkItem({ title: 'A', project: 'UberFix' }, 'user', 'admin');
    await createWorkItem({ title: 'B' }, 'user', 'admin');
    const items = await listWorkItems({ project: 'uberfix', status: 'waiting_assistant' });
    expect(items.map((item) => item.title)).toEqual(['A']);
  });

  it('refuses invalid input and never reuses an ID', async () => {
    await expect(createWorkItem({ title: ' ' }, 'user', 'a')).rejects.toThrow(/required/);
    await expect(createWorkItem({ title: 'x', status: 'approved' }, 'user', 'a')).rejects.toThrow();
    await createWorkItem({ title: 'x' }, 'user', 'a');
    await expect(replyToWorkItem('W-1', {}, 'user', 'a')).rejects.toThrow();
    await expect(getWorkItem('W-9')).rejects.toThrow(/No work item/);
    await deleteWorkItem('W-1');
    expect((await createWorkItem({ title: 'y' }, 'user', 'a')).id).toBe('W-2');
  });

  it('keeps access off by default', async () => {
    expect(await isAccessEnabled()).toBe(false);
  });
});

it('has every page text in Arabic', () => {
  for (const section of ['work', 'connect', 'chat', 'service'] as const) {
    expect(Object.keys(pagesAr[section]).sort()).toEqual(Object.keys(pagesEn[section]).sort());
  }
});
