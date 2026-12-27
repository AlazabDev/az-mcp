import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Request } from 'express';
import type { fetch } from 'undici';
import { copySecret, testStoredSecrets } from '../../src/alazab/vault/controller.js';
import { findProbe, testSecret } from '../../src/alazab/vault/probe.js';
import { getVault, revealSecret, saveSecret } from '../../src/alazab/vault/store.js';
import { VAULT_TOOLS } from '../../src/alazab/vault/tools.js';
import { OPS_TOOLS } from '../../src/alazab/ops/tools.js';

// The address check resolves names; tests must not depend on the network.
jest.mock('../../src/utils/ssrf.js', () => ({
  assertSafeUrl: jest.fn(async () => undefined),
  createSafeLookup: jest.fn(),
  UnsafeUrlError: class extends Error {},
}));

const X = 'x'.repeat(40);
const jwt = (payload: object) =>
  `eyJhbGciOiJIUzI1NiJ9.${Buffer.from(JSON.stringify(payload)).toString('base64url')}.sig`;
const save = (name: string, value: string, extra = {}) =>
  saveSecret({ name, value, allowedHosts: [], allowInServers: true, ...extra });
const answer = (status: number, body = '{}') => {
  const send = jest.fn(async () => new Response(body, { status }));
  return { send, as: send as unknown as typeof fetch };
};

beforeEach(() => {
  process.env.MCPHUB_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'vault-test-'));
  process.env.MCPHUB_CREDENTIAL_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString('base64');
});
afterEach(() => {
  fs.rmSync(process.env.MCPHUB_DATA_DIR!, { recursive: true, force: true });
  delete process.env.MCPHUB_DATA_DIR;
  delete process.env.MCPHUB_CREDENTIAL_ENCRYPTION_KEY;
});

describe('secret test', () => {
  it('sends each key only to the service that issued it', () => {
    const host = (name: string, value: string) => {
      const probe = findProbe(name, value);
      return probe && new URL(probe.url).host;
    };
    const ref = 'a'.repeat(20);
    expect(host('ANYTHING', `ghp_${X}`)).toBe('api.github.com');
    // The shape of the key wins over a misleading name.
    expect(host('OPENAI_API_KEY', `sk-ant-${X}`)).toBe('api.anthropic.com');
    expect(host('ANTHROPIC_API_KEY', `sk-proj-${X}`)).toBe('api.openai.com');
    expect(host('DEEPSEEK_API_KEY', `sk-${X}`)).toBe('api.deepseek.com');
    expect(host('META_TOKEN', `EAA${X}`)).toBe('graph.facebook.com');
    expect(host('BOT', `123456789:${X}`)).toBe('api.telegram.org');
    expect(host('K', jwt({ iss: 'supabase', ref }))).toBe(`${ref}.supabase.co`);
    for (const [name, value] of [
      ['SOME_KEY', `sk-${X}`],
      ['K', jwt({ iss: 'supabase', ref: 'evil.example.com/' })],
      ['K', jwt({ iss: 'other', ref })],
      ['DB_PASSWORD', 'correct horse battery'],
      ['DATABASE_URL', 'postgres://u:p@h/db'],
      ['PRIVATE_KEY', '-----BEGIN PRIVATE KEY-----'],
    ]) {
      expect(findProbe(name, value)).toBeUndefined();
    }
  });

  it.each([
    ['GITHUB_TOKEN', `ghp_${X}`, 200, '{}', 'valid'],
    ['GITHUB_TOKEN', `ghp_${X}`, 401, '{}', 'rejected'],
    ['GITHUB_TOKEN', `ghp_${X}`, 500, '{}', 'unclear'],
    ['OPENAI_API_KEY', `sk-proj-${X}`, 403, '{"error":"missing scopes: model.read"}', 'limited'],
    ['META_TOKEN', `EAA${X}`, 400, '{"error":{"code":190}}', 'rejected'],
    ['META_TOKEN', `EAA${X}`, 400, '{"error":{"code":100}}', 'unclear'],
    ['GEMINI_API_KEY', `AIza${X}`, 400, '{"reason":"API_KEY_INVALID"}', 'rejected'],
    ['RESEND_API_KEY', `re_${X}`, 401, '{"name":"restricted_api_key"}', 'limited'],
    ['VERCEL_TOKEN', X, 403, '{"error":{"invalidToken":true}}', 'rejected'],
    ['SLACK', `xoxb-${X}`, 200, '{"ok":false}', 'rejected'],
  ])('%s: HTTP %#', async (name, value, status, body, outcome) => {
    await save(name, value);
    expect((await testSecret(name, answer(status, body).as)).outcome).toBe(outcome);
    expect((await getVault()).entries[0].lastTest?.outcome).toBe(outcome);
  });

  it('respects the allowed hosts and never follows a redirect', async () => {
    await save('GITHUB_TOKEN', `ghp_${X}`, { allowedHosts: ['github.example.com'] });
    const { send, as } = answer(200);
    expect(await testSecret('GITHUB_TOKEN', as)).toMatchObject({
      outcome: 'unsupported',
      detail: 'host',
    });
    expect(send).not.toHaveBeenCalled();
    await save('GITHUB_TOKEN', `ghp_${X}`);
    await testSecret('GITHUB_TOKEN', as);
    expect(send).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({ redirect: 'manual' }),
    );
  });

  it('leaves no trace of the secret in results or errors, and forgets the result of an old value', async () => {
    const value = `123456789:${X}`;
    await save('TELEGRAM_BOT', value);
    const failing = (async (url: string) => {
      throw new Error(`cannot reach ${url}`);
    }) as unknown as typeof fetch;
    const result = await testSecret('TELEGRAM_BOT', failing);
    expect(result).toMatchObject({ outcome: 'unclear', detail: 'connection' });
    expect(JSON.stringify([result, await getVault()])).not.toContain(X);
    await save('TELEGRAM_BOT', `${value}2`);
    expect((await getVault()).entries[0].lastTest).toBeUndefined();
  });

  it('accepts ten names at most', async () => {
    const res = { setHeader: jest.fn(), json: jest.fn(), status: jest.fn().mockReturnThis() };
    await testStoredSecrets({ body: { names: Array(11).fill('A1') } } as Request, res as never);
    expect(res.status).toHaveBeenCalledWith(400);
  });
});

describe('copying a secret', () => {
  it('returns the value to the administrator, uncached, and records it first', async () => {
    await save('DB_PASSWORD', 'the-real-value', { enabled: false });
    const res = { setHeader: jest.fn(), json: jest.fn(), status: jest.fn().mockReturnThis() };
    await copySecret(
      { params: { name: 'DB_PASSWORD' }, user: { username: 'azab' } } as unknown as Request,
      res as never,
    );
    expect(res.json).toHaveBeenCalledWith({ success: true, data: { value: 'the-real-value' } });
    expect(res.setHeader).toHaveBeenCalledWith('Cache-Control', 'no-store');
    const vault = await getVault();
    expect(vault.usage[0]).toMatchObject({
      secret: 'DB_PASSWORD',
      actor: 'azab (dashboard)',
      outcome: 'copied',
    });
    expect(JSON.stringify(vault)).not.toContain('the-real-value');
    await expect(revealSecret('MISSING', 'azab')).rejects.toThrow(/No secret/);
  });

  it('is not offered to AI clients', () => {
    const names = [...VAULT_TOOLS, ...OPS_TOOLS].map((tool) => tool.name).join(' ');
    expect(names).not.toMatch(/copy|reveal|export|test/);
    const routes = fs.readFileSync(path.join(process.cwd(), 'src/routes/index.ts'), 'utf8');
    for (const route of ['secrets/:name/copy', 'alazab-vault/test']) {
      expect(routes.slice(routes.indexOf(route)).slice(0, 120)).toContain('requireSignedInPerson');
    }
  });
});
