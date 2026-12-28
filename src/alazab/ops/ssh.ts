import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { getDataDir } from '../../utils/dataDir.js';
import { AlazabError } from '../errors.js';
import { redactDeep, redactText } from './redact.js';

/** AlazabCore: the SSH client. It can only talk to the agent on servers added with add-server.sh. */

export interface ServerConnection {
  id: string;
  host: string;
  port: number;
  user: string;
  /** /etc/machine-id of the server. The agent refuses a request meant for another machine. */
  machineId: string;
}

export interface AgentRequest {
  op: 'health' | 'services' | 'logs' | 'ports' | 'inspect' | 'action' | 'task' | 'command';
  args?: Record<string, unknown>;
  requestId?: string;
  actor?: string;
}

const MAX_ANSWER = 1024 * 1024;
const SERVER_ID = /^[a-z][a-z0-9-]{1,30}$/;

export const getOpsDir = (): string => path.join(getDataDir(), 'alazab-ops');
const serverFile = (id: string, suffix: string) =>
  path.join(getOpsDir(), 'servers', `${id}${suffix}`);

const parseConnection = (id: string, raw: string): ServerConnection => {
  const { host, port, user, machineId } = JSON.parse(raw) as Partial<ServerConnection>;
  if (
    typeof host !== 'string' ||
    !/^[A-Za-z0-9][A-Za-z0-9.:-]{0,252}$/.test(host) ||
    typeof user !== 'string' ||
    !/^[a-z_][a-z0-9_-]{0,31}$/.test(user) ||
    !Number.isInteger(port) ||
    port! < 1 ||
    port! > 65535 ||
    !/^[0-9a-f]{32}$/.test(machineId ?? '')
  ) {
    throw new AlazabError(`The connection file of ${id} is invalid; run add-server.sh again`, 500);
  }
  return { id, host, port: port!, user, machineId: machineId! };
};

/** Addresses come from files written on the hub's server; no page or MCP tool can change them. */
export const listConnections = async (): Promise<ServerConnection[]> => {
  let names: string[];
  try {
    names = await fs.readdir(path.join(getOpsDir(), 'servers'));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw new AlazabError('The server connections cannot be read', 500);
  }
  const ids = names
    .filter((name) => name.endsWith('.json') && SERVER_ID.test(name.slice(0, -5)))
    .map((name) => name.slice(0, -5))
    .sort();
  return Promise.all(
    ids.map(async (id) => parseConnection(id, await fs.readFile(serverFile(id, '.json'), 'utf8'))),
  );
};

export const getConnection = async (id: string): Promise<ServerConnection> => {
  const connection = (await listConnections()).find((item) => item.id === id);
  if (!connection) throw new AlazabError(`No server named ${id.slice(0, 40)}`, 404);
  return connection;
};

const explain = (stderr: string): string => {
  if (
    /host key verification failed|identification has changed|no .*host key is known/i.test(stderr)
  ) {
    return 'its SSH identity does not match the saved one, so nothing was sent. If the server was rebuilt, run add-server.sh again';
  }
  if (/permission denied/i.test(stderr)) return 'the server refused the hub key';
  if (/timed out|no route|unreachable|refused/i.test(stderr)) return 'it cannot be reached';
  if (/could not resolve/i.test(stderr)) return 'its address cannot be found';
  return 'the SSH connection failed';
};

/** Send one request to the agent. Failures before the agent answers never look like a success. */
export const callAgent = async (
  connection: ServerConnection,
  request: AgentRequest,
  timeoutMs = 45_000,
): Promise<Record<string, unknown>> => {
  const { id, host, port, user, machineId } = connection;
  const changes = ['action', 'task', 'command'].includes(request.op);
  const options = [
    'IdentitiesOnly=yes',
    'IdentityAgent=none',
    'BatchMode=yes',
    'StrictHostKeyChecking=yes',
    `HostKeyAlias=${id}`,
    `UserKnownHostsFile="${serverFile(id, '.known_hosts')}"`,
    'GlobalKnownHostsFile=/dev/null',
    'ClearAllForwardings=yes',
    'ConnectTimeout=10',
    'ServerAliveInterval=15',
    'ServerAliveCountMax=3',
  ];
  const args = [
    '-T',
    '-F',
    'none',
    '-i',
    path.join(getOpsDir(), 'id_ed25519'),
    '-p',
    String(port),
    '-l',
    user,
  ];
  const { code, stdout, stderr, stopped } = await new Promise<{
    code: number | null;
    stdout: string;
    stderr: string;
    stopped?: string;
  }>((resolve, reject) => {
    const child = spawn(
      'ssh',
      [...args, ...options.flatMap((option) => ['-o', option]), '--', host],
      {
        stdio: ['pipe', 'pipe', 'pipe'],
        // The hub's environment holds secrets; ssh gets none of it.
        env: { PATH: process.env.PATH, HOME: process.env.HOME, LANG: 'C' },
      },
    );
    const chunks: Buffer[] = [];
    let size = 0;
    let errorText = '';
    let stopped: string | undefined;
    const stop = (reason: string) => {
      stopped ??= reason;
      child.kill('SIGKILL');
    };
    const timer = setTimeout(() => stop('it did not answer in time'), timeoutMs);
    child.stdout.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > MAX_ANSWER) stop('its answer was too large');
      else chunks.push(chunk);
    });
    child.stderr.on('data', (chunk: Buffer) => {
      errorText = (errorText + chunk.toString('utf8')).slice(-4000);
    });
    // ssh may exit before reading the request; the exit code tells the story.
    child.stdin.on('error', () => undefined);
    child.on('error', () => {
      clearTimeout(timer);
      reject(new AlazabError('ssh is not installed on the hub server', 500));
    });
    child.on('close', (exitCode) => {
      clearTimeout(timer);
      resolve({
        code: exitCode,
        stdout: Buffer.concat(chunks).toString('utf8'),
        stderr: errorText,
        stopped,
      });
    });
    child.stdin.end(JSON.stringify({ ...request, machineId }));
  });

  const unknown = changes
    ? ' The change may still have happened: check the service before trying again.'
    : '';
  if (stopped) throw new AlazabError(`${id}: ${stopped}.${unknown}`, 504);
  let answer: { ok?: unknown; data?: unknown; error?: unknown };
  try {
    answer = JSON.parse(stdout) as typeof answer;
  } catch {
    if (code === 255) {
      const reason = explain(stderr);
      // Without these causes the link may have dropped after the request was sent.
      const sent = reason === 'the SSH connection failed' ? unknown : '';
      throw new AlazabError(`${id}: ${reason}.${sent}`, 502);
    }
    throw new AlazabError(
      `${id}: the agent did not answer correctly; run add-server.sh again.${unknown}`,
      502,
    );
  }
  if (answer.ok !== true) {
    throw new AlazabError(
      `${id}: ${redactText(String(answer.error ?? 'the agent refused')).slice(0, 2000)}`,
    );
  }
  return redactDeep(answer.data) as Record<string, unknown>;
};
