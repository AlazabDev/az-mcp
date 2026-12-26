import { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import {
  decryptCredentialValues,
  encryptCredentialValues,
} from '../../services/credentialBindingService.js';
import { getDataDir } from '../../utils/dataDir.js';
import {
  VaultError,
  isScopeEqual,
  parseHosts,
  parsePlacement,
  parseSecretName,
  parseSecretValue,
  scopeIdentity,
  type SecretScope,
} from './policy.js';

const VAULT_NAMESPACE = 'alazab-vault';
const MAX_USAGE_RECORDS = 200;
const MAX_PENDING_REQUESTS = 20;
const MAX_ENTRIES = 200;

export interface VaultEntry extends SecretScope {
  description: string;
  status: 'requested' | 'ready';
  enabled: boolean;
  expiresAt?: string;
  requestedBy?: string;
  encryptedValue?: string;
  createdAt: string;
  updatedAt: string;
  lastUsedAt?: string;
}

export interface VaultUsage {
  at: string;
  secret: string;
  actor: string;
  method: string;
  host: string;
  path: string;
  outcome: string;
}

interface VaultFile {
  version: 1;
  mcpEnabled: boolean;
  entries: VaultEntry[];
  usage: VaultUsage[];
}

export type PublicVaultEntry = Omit<VaultEntry, 'encryptedValue'> & { hasValue: boolean };

const vaultPath = (): string => path.join(getDataDir(), 'alazab-vault.json');

const read = async (): Promise<VaultFile> => {
  try {
    return JSON.parse(await fs.readFile(vaultPath(), 'utf8')) as VaultFile;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return { version: 1, mcpEnabled: false, entries: [], usage: [] };
    }
    // Never continue with an empty vault: the next write would destroy the real one.
    throw new VaultError('The vault file cannot be read; check data/alazab-vault.json', 500);
  }
};

const write = async (file: VaultFile): Promise<void> => {
  const target = vaultPath();
  const temporary = `${target}.${randomUUID()}.tmp`;
  await fs.mkdir(path.dirname(target), { recursive: true });
  try {
    await fs.writeFile(temporary, JSON.stringify(file, null, 2), { mode: 0o600, flag: 'wx' });
    await fs.rename(temporary, target);
  } finally {
    await fs.rm(temporary, { force: true });
  }
};

let queue: Promise<unknown> = Promise.resolve();

/** Run read-modify-write cycles one at a time. */
const update = <T>(change: (file: VaultFile) => Promise<T> | T): Promise<T> => {
  const run = queue.then(async () => {
    const file = await read();
    const result = await change(file);
    await write(file);
    return result;
  });
  queue = run.catch(() => undefined);
  return run;
};

const toPublic = ({ encryptedValue, ...entry }: VaultEntry): PublicVaultEntry => ({
  ...entry,
  hasValue: Boolean(encryptedValue),
});

const find = (file: VaultFile, name: string): VaultEntry => {
  const entry = file.entries.find((item) => item.name === name);
  if (!entry) throw new VaultError(`No secret named ${name}`, 404);
  return entry;
};

const parseText = (value: unknown, max: number): string =>
  typeof value === 'string' ? value.trim().slice(0, max) : '';

const parseExpiry = (value: unknown): string | undefined => {
  if (value === undefined || value === null || value === '') return undefined;
  const time = typeof value === 'string' ? Date.parse(value) : NaN;
  if (!Number.isFinite(time)) throw new VaultError('Invalid expiry date');
  return new Date(time).toISOString();
};

export const getVault = async () => {
  const file = await read();
  return {
    mcpEnabled: file.mcpEnabled,
    entries: file.entries.map(toPublic),
    usage: [...file.usage].reverse(),
  };
};

export const isVaultMcpEnabled = async (): Promise<boolean> => (await read()).mcpEnabled === true;

export const setVaultMcpEnabled = (enabled: boolean): Promise<void> =>
  update((file) => {
    file.mcpEnabled = enabled;
  });

/** Create or change an entry. Any change to where the secret may go needs the value again. */
export const saveSecret = (input: Record<string, unknown>): Promise<PublicVaultEntry> =>
  update(async (file) => {
    const scope: SecretScope = {
      name: parseSecretName(input.name),
      allowedHosts: parseHosts(input.allowedHosts),
      placement: parsePlacement(input.placement),
      access: input.access === 'write' ? 'write' : 'read',
      allowInServers: input.allowInServers === true,
    };
    if (scope.allowedHosts.length === 0) throw new VaultError('Add at least one allowed host');
    const existing = file.entries.find((item) => item.name === scope.name);
    if (!existing && file.entries.length >= MAX_ENTRIES) throw new VaultError('The vault is full');
    const hasNewValue = typeof input.value === 'string' && input.value.trim() !== '';
    if (!hasNewValue && !(existing?.encryptedValue && isScopeEqual(existing, scope))) {
      throw new VaultError('Enter the secret value again to change where it can be used');
    }
    const now = new Date().toISOString();
    const entry: VaultEntry = {
      ...scope,
      description: parseText(input.description, 300),
      status: 'ready',
      enabled: input.enabled !== false,
      expiresAt: parseExpiry(input.expiresAt),
      requestedBy: existing?.requestedBy,
      encryptedValue: hasNewValue
        ? await encryptCredentialValues(VAULT_NAMESPACE, scopeIdentity(scope), {
            value: parseSecretValue(input.value),
          })
        : existing!.encryptedValue,
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
      lastUsedAt: existing?.lastUsedAt,
    };
    if (existing) file.entries[file.entries.indexOf(existing)] = entry;
    else file.entries.push(entry);
    return toPublic(entry);
  });

export const deleteSecret = (name: string): Promise<void> =>
  update((file) => {
    const entry = find(file, name);
    file.entries.splice(file.entries.indexOf(entry), 1);
  });

/** Record that an AI client needs a secret. It never touches an existing entry. */
export const requestSecret = (
  input: { name: unknown; reason: unknown; suggestedHosts?: unknown },
  actor: string,
): Promise<{ entry: PublicVaultEntry; created: boolean }> =>
  update((file) => {
    const name = parseSecretName(input.name);
    const existing = file.entries.find((item) => item.name === name);
    if (existing) return { entry: toPublic(existing), created: false };
    if (file.entries.filter((item) => item.status === 'requested').length >= MAX_PENDING_REQUESTS) {
      throw new VaultError('Too many pending requests; ask the administrator to review them', 429);
    }
    const now = new Date().toISOString();
    const entry: VaultEntry = {
      name,
      description: parseText(input.reason, 300),
      allowedHosts: parseHosts(input.suggestedHosts ?? []),
      placement: { type: 'bearer' },
      access: 'read',
      allowInServers: false,
      status: 'requested',
      enabled: false,
      requestedBy: actor,
      createdAt: now,
      updatedAt: now,
    };
    file.entries.push(entry);
    return { entry: toPublic(entry), created: true };
  });

export const isUsable = (entry: VaultEntry): boolean =>
  entry.status === 'ready' &&
  entry.enabled &&
  Boolean(entry.encryptedValue) &&
  (!entry.expiresAt || Date.parse(entry.expiresAt) > Date.now());

const decrypt = async (entry: VaultEntry): Promise<string> => {
  const values = await decryptCredentialValues({
    serverName: VAULT_NAMESPACE,
    username: scopeIdentity(entry),
    encryptedValues: entry.encryptedValue!,
  } as Parameters<typeof decryptCredentialValues>[0]);
  return values.value;
};

/** Internal use only: callers must never return `value` to a client. */
export const openSecret = async (name: string): Promise<{ scope: SecretScope; value: string }> => {
  const entry = find(await read(), parseSecretName(name));
  if (!isUsable(entry)) {
    throw new VaultError(`${entry.name} is not ready: it is waiting for a value, disabled or expired`, 409);
  }
  return { scope: entry, value: await decrypt(entry) };
};

export const listUsable = async (): Promise<
  { scope: SecretScope; open: () => Promise<string> }[]
> =>
  (await read()).entries
    .filter(isUsable)
    .map((entry) => ({ scope: entry, open: () => decrypt(entry) }));

export const recordUsage = (usage: Omit<VaultUsage, 'at'>): Promise<void> =>
  update((file) => {
    const at = new Date().toISOString();
    file.usage.push({ at, ...usage });
    file.usage.splice(0, Math.max(0, file.usage.length - MAX_USAGE_RECORDS));
    const entry = file.entries.find((item) => item.name === usage.secret);
    if (entry) entry.lastUsedAt = at;
  });
