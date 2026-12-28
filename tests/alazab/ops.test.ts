import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Request, Response } from 'express';
import { opsAr, opsEn } from '../../frontend/src/alazab/ops/locales.js';
import { readAudit } from '../../src/alazab/ops/audit.js';
import { requireSignedInPerson } from '../../src/alazab/http.js';
import { redactText } from '../../src/alazab/ops/redact.js';
import {
  decideRequest,
  getRequest,
  isOpsEnabled,
  listServers,
  readServer,
  requestChange,
  setLevel,
} from '../../src/alazab/ops/store.js';
import { OPS_TOOLS } from '../../src/alazab/ops/tools.js';

const MACHINE = 'a'.repeat(32);
const originalPath = process.env.PATH;
let dir: string;

// A stand-in for ssh: records its arguments and the request, then prints what the test prepared.
const fakeSsh = (answer: string, exitCode = 0, stderr = '') => {
  fs.writeFileSync(path.join(dir, 'answer'), answer);
  fs.writeFileSync(
    path.join(dir, 'bin', 'ssh'),
    `#!/bin/sh\nprintf '%s\\n' "$@" > ${dir}/args\ncat > ${dir}/request\necho x >> ${dir}/calls\nenv > ${dir}/env\necho "${stderr}" >&2\ncat ${dir}/answer\nexit ${exitCode}\n`,
    { mode: 0o755 },
  );
};
const calls = () =>
  fs.existsSync(path.join(dir, 'calls')) ? fs.readFileSync(path.join(dir, 'calls'), 'utf8').length / 2 : 0;
const connect = (id: string, machineId = MACHINE, host = '10.0.0.1') =>
  fs.writeFileSync(
    path.join(dir, 'alazab-ops', 'servers', `${id}.json`),
    JSON.stringify({ host, port: 22, user: 'alazabops', machineId }),
  );
const restart = { server: 'oci1', op: 'action' as const, args: { service: 'nginx', action: 'restart' }, reason: 'test' };
const settled = async (id: string) => {
  for (let i = 0; i < 100; i += 1) {
    const request = await getRequest(id);
    if (request.status !== 'running') return request;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error('still running');
};

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ops-'));
  process.env.MCPHUB_DATA_DIR = dir;
  fs.mkdirSync(path.join(dir, 'bin'));
  fs.mkdirSync(path.join(dir, 'alazab-ops', 'servers'), { recursive: true });
  process.env.PATH = `${path.join(dir, 'bin')}:${originalPath}`;
  connect('oci1');
  fakeSsh(JSON.stringify({ ok: true, data: { ok: true, after: { state: 'active' } } }));
});
afterEach(() => {
  process.env.PATH = originalPath;
  delete process.env.MCPHUB_DATA_DIR;
  fs.rmSync(dir, { recursive: true, force: true });
});

describe('operations access', () => {
  it('starts switched off, with every server read-only', async () => {
    expect(await isOpsEnabled()).toBe(false);
    expect(await listServers()).toEqual([{ id: 'oci1', host: '10.0.0.1', level: 'read' }]);
    await expect(requestChange(restart, 'ai')).rejects.toThrow(/read-only/);
    expect(calls()).toBe(0);
  });

  it('sends nothing to a server that is off', async () => {
    await setLevel('oci1', 'off', 'admin');
    await expect(readServer('oci1', { op: 'health' }, 'ai')).rejects.toThrow(/switched off/);
    expect(calls()).toBe(0);
  });

  it('refuses unknown servers, levels and unsafe connection files', async () => {
    await expect(readServer('../x', { op: 'health' }, 'ai')).rejects.toThrow(/No server/);
    await expect(setLevel('oci1', 'root', 'admin')).rejects.toThrow(/Unknown/);
    connect('oci2', MACHINE, '-oProxyCommand=id');
    await expect(listServers()).rejects.toThrow(/invalid/);
  });

  it('lets only a signed-in person decide', () => {
    const outcome = (authVia?: string) => {
      const next = jest.fn();
      const res = { status: jest.fn().mockReturnThis(), json: jest.fn() };
      requireSignedInPerson({ authVia } as unknown as Request, res as unknown as Response, next);
      return next.mock.calls.length === 1;
    };
    expect(outcome('jwt')).toBe(true);
    expect(outcome('sso')).toBe(true);
    for (const via of ['bearer', 'forward-auth', 'skip-auth', undefined]) expect(outcome(via)).toBe(false);
    expect(OPS_TOOLS.some((tool) => /approve|decide|level|reject/.test(tool.name))).toBe(false);
  });
});

describe('changes', () => {
  it('waits for the administrator, runs once and records every step', async () => {
    await setLevel('oci1', 'approve', 'admin');
    const { request } = await requestChange(restart, 'admin via Claude');
    expect(request.status).toBe('pending');
    expect(calls()).toBe(0);
    // Asking again does not queue a second restart.
    expect((await requestChange(restart, 'admin via ChatGPT')).request.id).toBe(request.id);
    await decideRequest(request.id, true, 'azab');
    expect(await settled(request.id)).toMatchObject({ status: 'done', decidedBy: 'azab' });
    expect(calls()).toBe(1);
    await expect(decideRequest(request.id, true, 'azab')).rejects.toThrow(/no longer waiting/);
    const sent = JSON.parse(fs.readFileSync(path.join(dir, 'request'), 'utf8'));
    expect(sent).toMatchObject({ op: 'action', machineId: MACHINE, args: restart.args, requestId: 'R-1' });
    expect((await readAudit()).map((entry) => entry.event)).toEqual(['action', 'approve', 'request', 'level']);
  });

  it('never runs a rejected, expired or outdated request', async () => {
    await setLevel('oci1', 'approve', 'admin');
    const first = (await requestChange(restart, 'ai')).request.id;
    await decideRequest(first, false, 'azab');

    const second = (await requestChange(restart, 'ai')).request.id;
    const file = path.join(dir, 'alazab-ops.json');
    const data = JSON.parse(fs.readFileSync(file, 'utf8'));
    data.requests[1].createdAt = new Date(Date.now() - 2 * 3600_000).toISOString();
    fs.writeFileSync(file, JSON.stringify(data));
    await expect(decideRequest(second, true, 'azab')).rejects.toThrow(/expired/);

    const third = (await requestChange(restart, 'ai')).request.id;
    connect('oci1', 'b'.repeat(32));
    await expect(decideRequest(third, true, 'azab')).rejects.toThrow(/replaced/);
    connect('oci1');
    await setLevel('oci1', 'read', 'admin');
    await expect(decideRequest(third, true, 'azab')).rejects.toThrow(/no longer allows/);
    expect(calls()).toBe(0);
  });

  it('runs at once on an operate server and reports an unhealthy result as a failure', async () => {
    await setLevel('oci1', 'operate', 'admin');
    expect((await requestChange(restart, 'ai')).request.status).toBe('done');
    fakeSsh(JSON.stringify({ ok: true, data: { ok: false, after: { state: 'failed' } } }));
    expect((await requestChange(restart, 'ai')).request.status).toBe('failed');
  });

  it('says that the state is unknown when the connection drops', async () => {
    await setLevel('oci1', 'operate', 'admin');
    fakeSsh('', 255, 'Connection closed by remote host');
    expect((await requestChange(restart, 'ai')).request.error).toMatch(/may still have happened/);
    fakeSsh('', 255, 'Host key verification failed.');
    expect((await requestChange(restart, 'ai')).request.error).toMatch(/nothing was sent/);
  });
});

describe('repair commands', () => {
  const repair = (command: string) => ({ server: 'oci1', op: 'command' as const, args: { command }, reason: 'test' });

  it('always waits for approval, even where changes run at once, and runs the approved text', async () => {
    await expect(requestChange(repair('id'), 'ai')).rejects.toThrow(/read-only/);
    await setLevel('oci1', 'operate', 'admin');
    const command = 'chown app /opt/x && systemctl restart x\necho "تم"';
    const { request } = await requestChange(repair(command), 'ai');
    expect(request.status).toBe('pending');
    expect(calls()).toBe(0);
    await decideRequest(request.id, true, 'azab');
    expect((await settled(request.id)).status).toBe('done');
    expect(JSON.parse(fs.readFileSync(path.join(dir, 'request'), 'utf8')).args).toEqual({ command });
    expect((await readAudit()).filter((entry) => entry.detail.includes(command))).toHaveLength(3);
  });

  it('refuses text that would not look like what it does', async () => {
    await setLevel('oci1', 'approve', 'admin');
    for (const command of ['id\u202Emr', 'ls\u200b', 'a\rb', 'a\u001b[2K', ' ', 'x'.repeat(4001)]) {
      await expect(requestChange(repair(command), 'ai')).rejects.toThrow(/character/);
    }
  });
});

describe('ssh client', () => {
  it('pins the host key, uses only its own key and hides the hub environment', async () => {
    process.env.JWT_SECRET_FOR_TEST = 'hub-secret';
    await readServer('oci1', { op: 'health' }, 'ai');
    delete process.env.JWT_SECRET_FOR_TEST;
    const args = fs.readFileSync(path.join(dir, 'args'), 'utf8');
    for (const option of ['StrictHostKeyChecking=yes', 'IdentitiesOnly=yes', 'BatchMode=yes', 'HostKeyAlias=oci1']) {
      expect(args).toContain(option);
    }
    expect(fs.readFileSync(path.join(dir, 'env'), 'utf8')).not.toContain('hub-secret');
  });

  it('hides secrets in what a server returns', async () => {
    fakeSsh(JSON.stringify({ ok: true, data: { text: 'login DB_PASSWORD=hunter22 ok' } }));
    const { text } = await readServer('oci1', { op: 'logs' }, 'ai');
    expect(text).toBe('login DB_PASSWORD=[REDACTED] ok');
    for (const secret of [
      'Authorization: Bearer abcdef123456789',
      'postgres://app:s3cretpw@db/x',
      '{"api_key": "abc 123"}',
      `token ghp_${'x'.repeat(30)}`,
      'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.c2lnbmF0dXJl',
    ]) {
      expect(redactText(secret)).toContain('[REDACTED]');
      expect(redactText(secret)).not.toMatch(/abcdef123456789|s3cretpw|abc 123|x{30}|c2lnbmF0dXJl/);
    }
    expect(redactText('GET /products 200 in 12ms')).toBe('GET /products 200 in 12ms');
  });
});

it('ships a valid agent and scripts, and has every text in Arabic', () => {
  const folder = path.join(process.cwd(), 'deploy/alazab/ops');
  execFileSync('python3', ['-I', '-c', 'import sys; compile(open(sys.argv[1]).read(), "agent", "exec")', `${folder}/alazab-ops-agent`]);
  for (const script of ['add-server.sh', 'remove-server.sh']) execFileSync('bash', ['-n', `${folder}/${script}`]);
  const keys = (value: object): string[] =>
    Object.entries(value).flatMap(([key, item]) =>
      typeof item === 'object' ? keys(item).map((child) => `${key}.${child}`) : [key],
    );
  expect(keys(opsAr)).toEqual(keys(opsEn));
});

it('places the page next to a built-in menu item, which the dashboard requires to start', () => {
  const source = fs.readFileSync(path.join(process.cwd(), 'frontend/src/alazab/extension.tsx'), 'utf8');
  const own = [...source.matchAll(/^\s+id: '(alazab-[\w-]+)'/gm)].map((match) => match[1]);
  const anchors = [...source.matchAll(/(?:after|before): '([\w-]+)'/g)].map((match) => match[1]);
  expect(own).toContain('alazab-ops');
  expect(anchors.filter((anchor) => own.includes(anchor))).toEqual([]);
});
