import { AlazabError } from '../errors.js';
import { createJsonStore } from '../jsonStore.js';

export type WorkAuthor = 'user' | 'assistant';
/** Whose turn it is, or `done`. */
export type WorkStatus = 'waiting_user' | 'waiting_assistant' | 'done';

export interface WorkMessage {
  at: string;
  /** Set by the entry point: only the dashboard can write as `user`. */
  by: WorkAuthor;
  actor: string;
  text: string;
}

export interface WorkItem {
  id: string;
  title: string;
  project: string;
  status: WorkStatus;
  /** Suggested answers, shown as buttons on the dashboard. */
  options: string[];
  messages: WorkMessage[];
  createdAt: string;
  updatedAt: string;
}

interface WorkFile {
  version: 1;
  accessEnabled: boolean;
  nextId: number;
  items: WorkItem[];
}

const MAX_ITEMS = 500;
const MAX_MESSAGES = 100;
const MAX_TEXT = 8000;
const STATUSES: readonly WorkStatus[] = ['waiting_user', 'waiting_assistant', 'done'];

const store = createJsonStore<WorkFile>('alazab-work.json', () => ({
  version: 1,
  accessEnabled: false,
  nextId: 1,
  items: [],
}));

const text = (value: unknown, max: number, label: string, required = true): string => {
  const result = typeof value === 'string' ? value.trim() : '';
  if (required && !result) throw new AlazabError(`${label} is required`);
  if (result.length > max) throw new AlazabError(`${label} is longer than ${max} characters`);
  return result;
};

const parseStatus = (value: unknown): WorkStatus => {
  if (!STATUSES.includes(value as WorkStatus)) throw new AlazabError('Unknown status');
  return value as WorkStatus;
};

const parseOptions = (value: unknown): string[] => {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > 6) throw new AlazabError('Use at most 6 options');
  return [...new Set(value.map((option) => text(option, 120, 'Option')))];
};

const find = (file: WorkFile, id: string): WorkItem => {
  const item = file.items.find((entry) => entry.id === id);
  if (!item) throw new AlazabError(`No work item ${id.slice(0, 20)}`, 404);
  return item;
};

/** Claude's access to the workspace endpoint, vault tools included. Off by default. */
export const isAccessEnabled = async (): Promise<boolean> =>
  (await store.read()).accessEnabled === true;

export const setAccessEnabled = (enabled: boolean): Promise<void> =>
  store.update((file) => {
    file.accessEnabled = enabled;
  });

export const listWorkItems = async (
  filter: { status?: unknown; project?: unknown } = {},
): Promise<WorkItem[]> => {
  const status = filter.status === undefined ? undefined : parseStatus(filter.status);
  const project = typeof filter.project === 'string' ? filter.project.trim().toLowerCase() : '';
  return (await store.read()).items
    .filter((item) => !status || item.status === status)
    .filter((item) => !project || item.project.toLowerCase() === project)
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
};

export const getWorkItem = async (id: string): Promise<WorkItem> => find(await store.read(), id);

export const createWorkItem = (
  input: Record<string, unknown>,
  by: WorkAuthor,
  actor: string,
): Promise<WorkItem> =>
  store.update((file) => {
    if (file.items.length >= MAX_ITEMS) {
      const oldest = file.items
        .filter((item) => item.status === 'done')
        .sort((a, b) => a.updatedAt.localeCompare(b.updatedAt))[0];
      if (!oldest) throw new AlazabError('Too many open work items; finish or delete some', 409);
      file.items.splice(file.items.indexOf(oldest), 1);
    }
    const now = new Date().toISOString();
    const details = text(input.details, MAX_TEXT, 'Details', false);
    const item: WorkItem = {
      id: `W-${file.nextId}`,
      title: text(input.title, 200, 'Title'),
      project: text(input.project, 80, 'Project', false),
      status:
        input.status === undefined
          ? by === 'user'
            ? 'waiting_assistant'
            : 'waiting_user'
          : parseStatus(input.status),
      options: parseOptions(input.options),
      messages: details ? [{ at: now, by, actor, text: details }] : [],
      createdAt: now,
      updatedAt: now,
    };
    file.nextId += 1;
    file.items.push(item);
    return item;
  });

export const replyToWorkItem = (
  id: string,
  input: Record<string, unknown>,
  by: WorkAuthor,
  actor: string,
): Promise<WorkItem> =>
  store.update((file) => {
    const item = find(file, id);
    const message = text(input.text, MAX_TEXT, 'Text', false);
    if (!message && input.status === undefined) throw new AlazabError('Write a reply or set a status');
    const now = new Date().toISOString();
    if (message) {
      if (item.messages.length >= MAX_MESSAGES) {
        throw new AlazabError('This item is full; continue in a new one', 409);
      }
      item.messages.push({ at: now, by, actor, text: message });
    }
    item.status =
      input.status === undefined
        ? by === 'user'
          ? 'waiting_assistant'
          : 'waiting_user'
        : parseStatus(input.status);
    // Buttons belong to the latest question only.
    item.options = by === 'assistant' ? parseOptions(input.options) : [];
    item.updatedAt = now;
    return item;
  });

export const deleteWorkItem = (id: string): Promise<void> =>
  store.update((file) => {
    file.items.splice(file.items.indexOf(find(file, id)), 1);
  });
