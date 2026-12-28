import { AlazabError } from '../errors.js';
import { createJsonStore } from '../jsonStore.js';
import { audit } from './audit.js';
import {
  callAgent,
  getConnection,
  listConnections,
  type AgentRequest,
  type ServerConnection,
} from './ssh.js';

/** What AI clients may do on a server. The agent's own allow list applies on top of it. */
export const ACCESS_LEVELS = ['off', 'read', 'approve', 'operate'] as const;
export type AccessLevel = (typeof ACCESS_LEVELS)[number];

export type RequestStatus = 'pending' | 'running' | 'done' | 'failed' | 'rejected' | 'expired';

export interface OpsRequest {
  id: string;
  server: string;
  /** The machine the request was made for. A replaced server needs a new request. */
  machineId: string;
  op: 'action' | 'task' | 'command';
  args: Record<string, string>;
  reason: string;
  actor: string;
  status: RequestStatus;
  createdAt: string;
  updatedAt: string;
  decidedBy?: string;
  result?: unknown;
  error?: string;
}

interface OpsFile {
  version: 1;
  accessEnabled: boolean;
  levels: Record<string, AccessLevel>;
  nextId: number;
  requests: OpsRequest[];
}

export const PENDING_TTL_MS = 60 * 60_000;
const RUNNING_LIMIT_MS = 20 * 60_000;
const HIDDEN_CHARACTERS =
  // eslint-disable-next-line no-control-regex
  /[\u0000-\u0008\u000b-\u001f\u007f-\u00a0\u00ad\u061c\u200b-\u200f\u2028-\u202f\u2060-\u206f\u3000\ufeff]/;
const MAX_PENDING = 20;
const MAX_REQUESTS = 200;
const TIMEOUTS = { action: 180_000, task: 930_000, command: 640_000 } as const;

const store = createJsonStore<OpsFile>('alazab-ops.json', () => ({
  version: 1,
  accessEnabled: false,
  levels: {},
  nextId: 1,
  requests: [],
}));

const levelOf = (file: OpsFile, id: string): AccessLevel =>
  ACCESS_LEVELS.includes(file.levels[id]) ? file.levels[id] : 'read';

/** Close requests nobody decided, and runs that a hub restart interrupted. */
const settle = (file: OpsFile): void => {
  const now = Date.now();
  for (const request of file.requests) {
    if (request.status === 'pending' && now - Date.parse(request.createdAt) > PENDING_TTL_MS) {
      request.status = 'expired';
    } else if (
      request.status === 'running' &&
      now - Date.parse(request.updatedAt) > RUNNING_LIMIT_MS
    ) {
      request.status = 'failed';
      request.error = 'The hub lost track of this change. It may have happened: check the service.';
    }
  }
};

const read = async (): Promise<OpsFile> => {
  const file = await store.read();
  settle(file);
  return file;
};

export const isOpsEnabled = async (): Promise<boolean> =>
  (await store.read()).accessEnabled === true;

export const setOpsEnabled = async (enabled: boolean, actor: string): Promise<void> => {
  await store.update((file) => {
    file.accessEnabled = enabled;
  });
  await audit({
    actor,
    server: '-',
    event: 'access',
    detail: enabled ? 'on' : 'off',
    outcome: 'ok',
  });
};

export const setLevel = async (id: string, level: unknown, actor: string): Promise<void> => {
  if (!ACCESS_LEVELS.includes(level as AccessLevel)) throw new AlazabError('Unknown access level');
  await getConnection(id);
  await store.update((file) => {
    file.levels[id] = level as AccessLevel;
  });
  await audit({ actor, server: id, event: 'level', detail: String(level), outcome: 'ok' });
};

export const listServers = async () => {
  const [file, connections] = await Promise.all([read(), listConnections()]);
  return connections.map(({ id, host }) => ({ id, host, level: levelOf(file, id) }));
};

const requireLevel = async (
  id: string,
): Promise<{ connection: ServerConnection; level: AccessLevel }> => {
  const connection = await getConnection(id);
  const level = levelOf(await read(), id);
  if (level === 'off') throw new AlazabError(`${id} is switched off for AI clients`, 403);
  return { connection, level };
};

/** A read-only operation, recorded with its outcome. */
export const readServer = async (
  id: string,
  request: Pick<AgentRequest, 'op' | 'args'>,
  actor: string,
  checkLevel = true,
): Promise<Record<string, unknown>> => {
  const connection = checkLevel ? (await requireLevel(id)).connection : await getConnection(id);
  const entry = {
    actor,
    server: id,
    event: request.op,
    detail: JSON.stringify(request.args ?? {}),
  };
  try {
    const data = await callAgent(connection, { ...request, actor });
    await audit({ ...entry, outcome: 'ok' });
    return data;
  } catch (error) {
    await audit({ ...entry, outcome: `failed: ${(error as Error).message}` });
    throw error;
  }
};

const find = (file: OpsFile, id: string): OpsRequest => {
  const request = file.requests.find((item) => item.id === id);
  if (!request) throw new AlazabError(`No request ${id.slice(0, 20)}`, 404);
  return request;
};

export const getRequest = async (id: string): Promise<OpsRequest> => find(await read(), id);

export const listRequests = async (): Promise<OpsRequest[]> =>
  [...(await read()).requests].reverse();

const describeChange = ({ op, args }: Pick<OpsRequest, 'op' | 'args'>): string =>
  op === 'action'
    ? `${args.action} ${args.service}`
    : op === 'task'
      ? `task ${args.task}`
      : `command: ${args.command}`;

/** Run a request that is already marked `running`. It always ends in `done` or `failed`. */
const execute = async (request: OpsRequest, connection: ServerConnection): Promise<OpsRequest> => {
  let outcome: Pick<OpsRequest, 'status' | 'result' | 'error'>;
  try {
    const result = await callAgent(
      connection,
      { op: request.op, args: request.args, requestId: request.id, actor: request.actor },
      TIMEOUTS[request.op],
    );
    outcome =
      result.ok === true
        ? { status: 'done', result }
        : {
            status: 'failed',
            result,
            error: 'It ran, but the result is not healthy. See the result.',
          };
  } catch (error) {
    outcome = {
      status: 'failed',
      error: error instanceof AlazabError ? error.message : 'The change failed unexpectedly',
    };
  }
  await audit({
    actor: request.actor,
    server: request.server,
    event: request.op,
    detail: describeChange(request),
    outcome: outcome.error ? `${outcome.status}: ${outcome.error}` : outcome.status,
    requestId: request.id,
  });
  return store.update((file) => {
    const saved = find(file, request.id);
    Object.assign(saved, outcome, { updatedAt: new Date().toISOString() });
    return saved;
  });
};

const inBackground = (request: OpsRequest, connection: ServerConnection): Promise<OpsRequest> => {
  const run = execute(request, connection);
  // The caller may stop waiting; a storage failure must not crash the hub.
  run.catch(() => undefined);
  return run;
};

/** Ask for a change: it waits for the administrator, or runs at once where the level allows it. */
export const requestChange = async (
  input: { server: string; op: OpsRequest['op']; args: Record<string, string>; reason: string },
  actor: string,
  waitMs = 40_000,
): Promise<{ request: OpsRequest; created: boolean }> => {
  const { connection, level } = await requireLevel(input.server);
  if (level === 'read') {
    throw new AlazabError(
      `${input.server} is read-only for AI clients. The administrator can change its level on the Operations page.`,
      403,
    );
  }
  if (input.op === 'command') {
    const { command } = input.args;
    if (!command.trim() || command.length > 4000)
      throw new AlazabError('command must be 1 to 4000 characters');
    // What the administrator reads must be what runs: nothing invisible, nothing that reorders the text.
    if (HIDDEN_CHARACTERS.test(command)) {
      throw new AlazabError('The command contains invisible or control characters');
    }
  }
  const reason = input.reason.trim().slice(0, 500);
  if (!reason) throw new AlazabError('Give a reason for the change');

  const { request, created } = await store.update((file) => {
    settle(file);
    // Read again inside the lock: the administrator may have lowered the level meanwhile.
    const current = levelOf(file, input.server);
    if (current === 'off' || current === 'read')
      throw new AlazabError('The access level changed', 403);
    const same = file.requests.find(
      (item) =>
        (item.status === 'pending' || item.status === 'running') &&
        item.server === input.server &&
        item.op === input.op &&
        JSON.stringify(item.args) === JSON.stringify(input.args),
    );
    if (same) return { request: same, created: false };
    if (file.requests.filter((item) => item.status === 'pending').length >= MAX_PENDING) {
      throw new AlazabError('Too many requests are waiting for the administrator', 429);
    }
    const now = new Date().toISOString();
    const item: OpsRequest = {
      id: `R-${file.nextId}`,
      server: input.server,
      machineId: connection.machineId,
      op: input.op,
      args: input.args,
      reason,
      actor,
      // A free command always waits for the administrator, whatever the level is.
      status: current === 'operate' && input.op !== 'command' ? 'running' : 'pending',
      createdAt: now,
      updatedAt: now,
    };
    file.nextId += 1;
    file.requests.push(item);
    while (file.requests.length > MAX_REQUESTS) {
      const index = file.requests.findIndex(
        (old) => old.status !== 'pending' && old.status !== 'running',
      );
      if (index === -1) break;
      file.requests.splice(index, 1);
    }
    return { request: item, created: true };
  });
  if (!created) return { request, created };

  await audit({
    actor,
    server: request.server,
    event: 'request',
    detail: `${describeChange(request)} (${reason})`,
    outcome: request.status === 'running' ? 'started' : 'waiting for approval',
    requestId: request.id,
  });
  if (request.status !== 'running') return { request, created };
  let timer: NodeJS.Timeout | undefined;
  const settled = await Promise.race([
    inBackground(request, connection),
    new Promise<OpsRequest>((resolve) => {
      timer = setTimeout(() => resolve(request), waitMs);
    }),
  ]);
  clearTimeout(timer);
  return { request: settled, created };
};

/** The administrator's decision, from the dashboard only. No MCP tool reaches this. */
export const decideRequest = async (
  id: string,
  approve: boolean,
  admin: string,
): Promise<OpsRequest> => {
  const connections = await listConnections();
  const request = await store.update((file) => {
    settle(file);
    const item = find(file, id);
    if (item.status !== 'pending')
      throw new AlazabError(`${id} is no longer waiting: ${item.status}`, 409);
    if (approve) {
      const connection = connections.find((entry) => entry.id === item.server);
      if (connection?.machineId !== item.machineId) {
        throw new AlazabError(`${item.server} was replaced or removed after this request`, 409);
      }
      if (!['approve', 'operate'].includes(levelOf(file, item.server))) {
        throw new AlazabError(`${item.server} no longer allows changes`, 409);
      }
    }
    item.status = approve ? 'running' : 'rejected';
    item.decidedBy = admin;
    item.updatedAt = new Date().toISOString();
    return { ...item };
  });
  await audit({
    actor: admin,
    server: request.server,
    event: approve ? 'approve' : 'reject',
    detail: describeChange(request),
    outcome: 'ok',
    requestId: id,
  });
  if (approve) {
    void inBackground(request, connections.find((entry) => entry.id === request.server)!);
  }
  return request;
};
