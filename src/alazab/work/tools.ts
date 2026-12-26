import { objectSchema, type ObjectArgSchema } from '../../services/adminMcp/toolKit.js';
import { getOverview } from './overview.js';
import { createWorkItem, getWorkItem, listWorkItems, replyToWorkItem } from './store.js';

export interface ToolContext {
  actor: string;
  baseUrl: string;
}

export interface AlazabTool {
  name: string;
  description: string;
  inputSchema: ObjectArgSchema;
  annotations: Record<string, boolean>;
  handler: (args: Record<string, any>, context: ToolContext) => Promise<unknown>;
}

const READ = { readOnlyHint: true, openWorldHint: false };
const WRITE = { readOnlyHint: false, destructiveHint: false, openWorldHint: false };
const ID = { type: 'string', description: 'Work item ID, for example W-12' } as const;
const STATUS = {
  type: 'string',
  enum: ['waiting_user', 'waiting_assistant', 'done'],
  description: 'Whose turn it is next, or done',
} as const;
const OPTIONS = {
  type: 'array',
  items: { type: 'string' },
  description: 'Up to 6 short answers the user can pick with one tap',
} as const;

export const WORK_TOOLS: readonly AlazabTool[] = [
  {
    name: 'work_overview',
    description:
      'Start here in every session. Returns the work waiting for you, the work waiting for the user, server states, groups with their MCP addresses, and secret names with their state.',
    inputSchema: objectSchema({}),
    annotations: READ,
    handler: (_args, { baseUrl }) => getOverview(baseUrl),
  },
  {
    name: 'work_list',
    description: 'List work items, newest change first, optionally by status or project.',
    inputSchema: objectSchema({ status: STATUS, project: { type: 'string' } }),
    annotations: READ,
    handler: async (args) =>
      (await listWorkItems(args)).slice(0, 100).map(({ messages, ...item }) => ({
        ...item,
        messageCount: messages.length,
      })),
  },
  {
    name: 'work_get',
    description: 'Read one work item with its full conversation.',
    inputSchema: objectSchema({ id: ID }, ['id']),
    annotations: READ,
    handler: (args) => getWorkItem(args.id),
  },
  {
    name: 'work_create',
    description:
      'Create a work item on the shared board: a question or decision for the user (default), a handover, or a task you will continue later (status waiting_assistant). Write it in the language the user works in. Never put secret values in it.',
    inputSchema: objectSchema(
      {
        title: { type: 'string', minLength: 1 },
        details: { type: 'string', description: 'What is needed and why, or what was done so far' },
        project: { type: 'string', description: 'Short project name used for grouping' },
        status: STATUS,
        options: OPTIONS,
      },
      ['title'],
    ),
    annotations: WRITE,
    handler: (args, { actor }) => createWorkItem(args, 'assistant', actor),
  },
  {
    name: 'work_reply',
    description:
      'Add an update to a work item and set whose turn it is. Without a status it waits for the user.',
    inputSchema: objectSchema(
      { id: ID, text: { type: 'string' }, status: STATUS, options: OPTIONS },
      ['id'],
    ),
    annotations: WRITE,
    handler: ({ id, ...input }, { actor }) => replyToWorkItem(id, input, 'assistant', actor),
  },
];
