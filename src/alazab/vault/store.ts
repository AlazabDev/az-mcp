import {
  decryptCredentialValues,
  encryptCredentialValues,
} from '../../services/credentialBindingService.js';
import { createJsonStore } from '../jsonStore.js';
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

/**
 * `valid`: the service accepted it. `limited`: the service knows it but refused this question.
 * `rejected`: the service does not accept it. `unclear`: no usable answer. `unsupported`: there is
 * no safe automatic test for this kind of secret.
 */
export type TestOutcome = 'valid' | 'limited' | 'rejected' | 'unclear' | 'unsupported';
export interface SecretTest {
  at: string;
  outcome: TestOutcome;
  service?: string;
  detail?: string;
}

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
  lastTest?: SecretTest;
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
  entries: VaultEntry[];
  usage: VaultUsage[];
}

export type PublicVaultEntry = Omit<VaultEntry, 'encryptedValue'> & { hasValue: boolean };

const { read, update } = createJsonStore<VaultFile>('alazab-vault.json', () => ({
  version: 1,
  entries: [],
  usage: [],
}));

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
    entries: file.entries.map(toPublic),
    usage: [...file.usage].reverse(),
  };
};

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
    if (scope.allowedHosts.length === 0 && !scope.allowInServers) {
      throw new VaultError('Add an allowed host, or allow hub servers to use the secret');
    }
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
      // A result belongs to the value that was tested.
      lastTest: hasNewValue ? undefined : existing?.lastTest,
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
    throw new VaultError(
      `${entry.name} is not ready: it is waiting for a value, disabled or expired`,
      409,
    );
  }
  return { scope: entry, value: await decrypt(entry) };
};

/** Open an entry even when it is disabled or expired: for the administrator's own copy and test. */
export const openStored = async (name: string): Promise<{ entry: VaultEntry; value: string }> => {
  const entry = find(await read(), name);
  if (!entry.encryptedValue) throw new VaultError(`${name} has no value yet`, 409);
  return { entry, value: await decrypt(entry) };
};

/** Recorded before the value is returned, so a copy can never happen without a trace. */
export const revealSecret = async (name: string, actor: string): Promise<{ value: string }> => {
  const { value } = await openStored(name);
  await recordUsage({ secret: name, actor, method: 'COPY', host: '', path: '', outcome: 'copied' });
  return { value };
};

/** Keep a test result, unless the value was replaced while the test was running. */
export const saveTest = (tested: VaultEntry, result: SecretTest): Promise<SecretTest> =>
  update((file) => {
    const entry = find(file, tested.name);
    if (entry.encryptedValue === tested.encryptedValue) entry.lastTest = result;
    return result;
  });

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
