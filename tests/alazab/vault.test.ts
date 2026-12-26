import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  buildRequestHeaders,
  checkRequestTarget,
  parseHosts,
  redactSecret,
  type SecretScope,
} from '../../src/alazab/vault/policy.js';
import {
  getVault,
  openSecret,
  requestSecret,
  saveSecret,
} from '../../src/alazab/vault/store.js';
import { vaultHttpRequest } from '../../src/alazab/vault/httpRequest.js';
import { getReferencedVaultValues } from '../../src/alazab/vault/serverEnvironment.js';

const SECRET = 'tok/en+value=1234567890';
const file = () => path.join(process.env.MCPHUB_DATA_DIR!, 'alazab-vault.json');
const base = {
  name: 'GITHUB_TOKEN',
  value: SECRET,
  allowedHosts: ['93.184.216.34'],
  placement: { type: 'bearer' },
  access: 'read',
};
const scope: SecretScope = {
  name: 'X1',
  allowedHosts: ['api.example.com'],
  placement: { type: 'bearer' },
  access: 'read',
  allowInServers: false,
};

beforeEach(() => {
  process.env.MCPHUB_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'vault-'));
  process.env.MCPHUB_CREDENTIAL_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString('base64');
});
afterEach(() => {
  fs.rmSync(process.env.MCPHUB_DATA_DIR!, { recursive: true, force: true });
  delete process.env.MCPHUB_DATA_DIR;
  delete process.env.MCPHUB_CREDENTIAL_ENCRYPTION_KEY;
});

describe('vault storage', () => {
  it('encrypts the value and never returns it', async () => {
    const saved = await saveSecret(base);
    expect(JSON.stringify([saved, await getVault()])).not.toContain(SECRET);
    expect(JSON.stringify(await getVault())).not.toContain('encryptedValue');
    expect(fs.readFileSync(file(), 'utf8')).not.toContain(SECRET);
    expect(fs.statSync(file()).mode & 0o777).toBe(0o600);
    expect((await openSecret('GITHUB_TOKEN')).value).toBe(SECRET);
  });

  it('requires the value again when the scope changes', async () => {
    await saveSecret(base);
    const { value: _value, ...withoutValue } = base;
    await expect(saveSecret({ ...withoutValue, description: 'new' })).resolves.toBeDefined();
    for (const change of [
      { allowedHosts: ['evil.example'] },
      { access: 'write' },
      { allowInServers: true },
      { placement: { type: 'header', headerName: 'X-Key' } },
    ]) {
      await expect(saveSecret({ ...withoutValue, ...change })).rejects.toThrow(/again/);
    }
  });

  it('cannot be opened after its hosts are edited in the file', async () => {
    await saveSecret(base);
    const stored = fs.readFileSync(file(), 'utf8').replace('93.184.216.34', 'evil.example');
    fs.writeFileSync(file(), stored);
    await expect(openSecret('GITHUB_TOKEN')).rejects.toThrow();
  });

  it('refuses disabled and expired secrets', async () => {
    await saveSecret({ ...base, enabled: false });
    await expect(openSecret('GITHUB_TOKEN')).rejects.toThrow(/not ready/);
    await saveSecret({ ...base, expiresAt: '2020-01-01' });
    await expect(openSecret('GITHUB_TOKEN')).rejects.toThrow(/not ready/);
  });

  it('lets a client request a secret but not change an existing one', async () => {
    const input = { name: 'NEW_KEY', reason: 'deploy', suggestedHosts: ['api.example.com'] };
    expect((await requestSecret(input, 'ai')).created).toBe(true);
    await expect(openSecret('NEW_KEY')).rejects.toThrow(/not ready/);
    await saveSecret(base);
    const again = await requestSecret(
      { name: 'GITHUB_TOKEN', reason: 'x', suggestedHosts: ['evil.example'] },
      'ai',
    );
    expect(again.created).toBe(false);
    expect(again.entry.allowedHosts).toEqual(['93.184.216.34']);
  });

  it('keeps a damaged vault file instead of replacing it', async () => {
    fs.writeFileSync(file(), '{broken');
    await expect(saveSecret(base)).rejects.toThrow(/cannot be read/);
    expect(fs.readFileSync(file(), 'utf8')).toBe('{broken');
  });

  it('keeps every concurrent change', async () => {
    await Promise.all(
      Array.from({ length: 8 }, (_, index) => saveSecret({ ...base, name: `KEY_${index}` })),
    );
    expect((await getVault()).entries).toHaveLength(8);
  });
});

describe('vault request policy', () => {
  it.each([
    'http://api.example.com/',
    'https://api.example.com.evil.test/',
    'https://evil.test/?u=api.example.com',
    'https://api.example.com:8443/',
    'https://api.example.com@evil.test/',
    'https://user:pw@api.example.com/',
    'file:///etc/passwd',
  ])('refuses %s', (url) => {
    expect(() => checkRequestTarget(scope, 'GET', url)).toThrow();
  });

  it('keeps read-only secrets read-only', () => {
    expect(checkRequestTarget(scope, 'GET', 'https://api.example.com/a').pathname).toBe('/a');
    expect(() => checkRequestTarget(scope, 'POST', 'https://api.example.com/')).toThrow(/read-only/);
    expect(() =>
      buildRequestHeaders(scope, SECRET, { 'X-HTTP-Method-Override': 'DELETE' }),
    ).toThrow(/not allowed/);
    expect(() => buildRequestHeaders(scope, SECRET, { Authorization: 'x' })).toThrow(/not allowed/);
  });

  it.each(['*.example.com', 'https://api.example.com', 'a b', 'api.example.com/path', ''])(
    'refuses the host %p',
    (host) => expect(() => parseHosts([host])).toThrow(),
  );

  it('redacts common encodings of the secret', () => {
    const text = [
      SECRET,
      encodeURIComponent(SECRET),
      Buffer.from(SECRET).toString('base64'),
      Buffer.from(SECRET).toString('hex'),
    ].join(' ');
    expect(redactSecret(text, SECRET)).toBe('[REDACTED] [REDACTED] [REDACTED] [REDACTED]');
    expect(redactSecret('pw longpassword', 'user:longpassword')).toBe('pw [REDACTED]');
  });
});

describe('vault_http_request', () => {
  it('sends the secret, redacts the echo and records the use', async () => {
    await saveSecret(base);
    const send = jest.fn(async (_url: string, init: any) =>
      new Response(`echo ${init.headers.authorization}`, { status: 200 }),
    );
    const result = await vaultHttpRequest(
      { secret: 'GITHUB_TOKEN', url: 'https://93.184.216.34/user?q=private' },
      'claude',
      send as any,
    );
    expect(send.mock.calls[0][1]).toMatchObject({
      redirect: 'manual',
      headers: { authorization: `Bearer ${SECRET}` },
    });
    expect(result).toMatchObject({ status: 200, body: 'echo Bearer [REDACTED]' });
    const { usage } = await getVault();
    expect(usage[0]).toMatchObject({ secret: 'GITHUB_TOKEN', actor: 'claude', path: '/user' });
    expect(JSON.stringify(usage)).not.toContain('private');
  });

  it('does not reach private addresses or leak transport errors', async () => {
    await saveSecret({ ...base, allowedHosts: ['127.0.0.1', '93.184.216.34'] });
    const send = jest.fn(async () => {
      throw new Error(`failed with ${SECRET}`);
    });
    await expect(
      vaultHttpRequest({ secret: 'GITHUB_TOKEN', url: 'https://127.0.0.1/' }, 'ai', send as any),
    ).rejects.toThrow(/private address/);
    expect(send).not.toHaveBeenCalled();
    await expect(
      vaultHttpRequest({ secret: 'GITHUB_TOKEN', url: 'https://93.184.216.34/' }, 'ai', send as any),
    ).rejects.toThrow('Request failed: the connection failed');
  });
});

describe('vault references in server configurations', () => {
  const headers = { Authorization: 'Bearer ${VAULT_GITHUB_TOKEN}' };
  const url = 'https://93.184.216.34/mcp';

  it('gives a referenced secret only to an allowed server', async () => {
    await saveSecret(base);
    expect(await getReferencedVaultValues({ url, headers })).toEqual({});
    await saveSecret({ ...base, allowInServers: true });
    await saveSecret({ ...base, name: 'OTHER_KEY', allowInServers: true });
    expect(await getReferencedVaultValues({ url, headers })).toEqual({ VAULT_GITHUB_TOKEN: SECRET });
    expect(await getReferencedVaultValues({ url: 'https://evil.example/mcp', headers })).toEqual({});
    expect(await getReferencedVaultValues({ url })).toEqual({});
  });

  it('allows an entry without hosts only for command servers', async () => {
    await expect(saveSecret({ ...base, allowedHosts: [] })).rejects.toThrow(/allowed host/);
    await saveSecret({ ...base, allowedHosts: [], allowInServers: true });
    const env = { TOKEN: '${VAULT_GITHUB_TOKEN}' };
    expect(await getReferencedVaultValues({ command: 'node', env })).toEqual({
      VAULT_GITHUB_TOKEN: SECRET,
    });
    expect(await getReferencedVaultValues({ url, headers })).toEqual({});
  });

  it('gives nothing when a displayed field mentions the vault', async () => {
    await saveSecret({ ...base, allowInServers: true });
    for (const leak of [{ description: '$VAULT_GITHUB_TOKEN' }, { url: `${url}?t=\${VAULT_GITHUB_TOKEN}` }]) {
      expect(await getReferencedVaultValues({ url, headers, ...leak })).toEqual({});
    }
  });
});
