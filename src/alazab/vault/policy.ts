import { isIP } from 'node:net';

/** Where the hub places a secret on an outbound request. The AI client never chooses this. */
export type SecretPlacement =
  | { type: 'bearer' }
  | { type: 'basic' }
  | { type: 'header'; headerName: string; prefix?: string };

/** The part of an entry that decides where a secret can go. Authenticated together with the value. */
export interface SecretScope {
  name: string;
  allowedHosts: string[];
  placement: SecretPlacement;
  /** `read` limits vault_http_request to GET and HEAD. */
  access: 'read' | 'write';
  /** Whether hub servers may reference the secret as ${VAULT_NAME}. */
  allowInServers: boolean;
}

/** A failure whose message is safe to show to the dashboard or an AI client. */
export class VaultError extends Error {
  constructor(
    message: string,
    readonly status = 400,
  ) {
    super(message);
    this.name = 'VaultError';
  }
}

export const SECRET_NAME_PATTERN = /^[A-Z][A-Z0-9_]{1,62}$/;
export const MIN_SECRET_LENGTH = 8;
const MAX_SECRET_LENGTH = 16 * 1024;
const HEADER_NAME_PATTERN = /^[A-Za-z0-9-]{1,64}$/;
const FORBIDDEN_PLACEMENT_HEADERS = new Set([
  'host',
  'cookie',
  'content-length',
  'content-type',
  'transfer-encoding',
  'connection',
  'accept',
]);

export const parseSecretName = (value: unknown): string => {
  const name = typeof value === 'string' ? value.trim() : '';
  if (!SECRET_NAME_PATTERN.test(name)) {
    throw new VaultError('Name must be 2-63 characters: A-Z, 0-9 and _, starting with a letter');
  }
  return name;
};

/** Exact host, optionally with a port. No wildcards, paths, schemes or credentials. */
export const parseHosts = (value: unknown): string[] => {
  if (!Array.isArray(value) || value.length > 20) {
    throw new VaultError('Allowed hosts must be a list of up to 20 hosts');
  }
  const hosts = value.map((item) => {
    const raw = typeof item === 'string' ? item.trim().toLowerCase() : '';
    const match = /^([a-z0-9](?:[a-z0-9.-]{0,251}[a-z0-9])?)(?::(\d{1,5}))?$/.exec(raw);
    if (!match || match[1].includes('..') || (match[2] && Number(match[2]) > 65535)) {
      throw new VaultError(`Invalid host: ${raw.slice(0, 80) || '(empty)'}. Use a form like api.github.com`);
    }
    return match[2] === '443' ? match[1] : raw;
  });
  return [...new Set(hosts)];
};

export const parsePlacement = (value: unknown): SecretPlacement => {
  const input = (value ?? { type: 'bearer' }) as Record<string, unknown>;
  if (input.type === 'bearer' || input.type === 'basic') return { type: input.type };
  if (input.type !== 'header') throw new VaultError('Unsupported secret placement');
  const headerName = typeof input.headerName === 'string' ? input.headerName.trim() : '';
  if (
    !HEADER_NAME_PATTERN.test(headerName) ||
    FORBIDDEN_PLACEMENT_HEADERS.has(headerName.toLowerCase())
  ) {
    throw new VaultError('Invalid header name');
  }
  const prefix = typeof input.prefix === 'string' ? input.prefix : '';
  if (prefix.length > 32 || /[^\x20-\x7e]/.test(prefix)) throw new VaultError('Invalid prefix');
  return { type: 'header', headerName, ...(prefix ? { prefix } : {}) };
};

export const parseSecretValue = (value: unknown): string => {
  const secret = typeof value === 'string' ? value.trim() : '';
  if (secret.length < MIN_SECRET_LENGTH || secret.length > MAX_SECRET_LENGTH) {
    throw new VaultError(`The secret must be between ${MIN_SECRET_LENGTH} and ${MAX_SECRET_LENGTH} characters`);
  }
  return secret;
};

export const isScopeEqual = (a: SecretScope, b: SecretScope): boolean =>
  scopeIdentity(a) === scopeIdentity(b);

/** Canonical form of a scope, used as the encryption identity. */
export const scopeIdentity = (scope: SecretScope): string =>
  JSON.stringify([
    scope.name,
    [...scope.allowedHosts].sort(),
    scope.placement.type,
    scope.placement.type === 'header' ? scope.placement.headerName.toLowerCase() : '',
    scope.placement.type === 'header' ? (scope.placement.prefix ?? '') : '',
    scope.access,
    scope.allowInServers,
  ]);

const READ_METHODS = new Set(['GET', 'HEAD']);
const WRITE_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

export const checkRequestTarget = (scope: SecretScope, method: string, rawUrl: string): URL => {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    throw new VaultError('Invalid URL');
  }
  if (url.protocol !== 'https:') throw new VaultError('Only https URLs are allowed');
  if (url.username || url.password) throw new VaultError('The URL must not contain credentials');
  if (!scope.allowedHosts.includes(url.host)) {
    throw new VaultError(`${scope.name} may not be sent to ${url.host}`, 403);
  }
  if (!READ_METHODS.has(method) && !WRITE_METHODS.has(method)) {
    throw new VaultError(`Unsupported method: ${method}`);
  }
  if (WRITE_METHODS.has(method) && scope.access !== 'write') {
    throw new VaultError(`${scope.name} is read-only: only GET and HEAD are allowed`, 403);
  }
  return url;
};

// Headers the client may set. Everything else, method overrides included, is refused.
const CLIENT_HEADERS = new Set([
  'accept',
  'accept-language',
  'content-type',
  'if-match',
  'if-none-match',
  'idempotency-key',
  'prefer',
  'range',
  'x-github-api-version',
  'anthropic-version',
  'notion-version',
]);

export const buildRequestHeaders = (
  scope: SecretScope,
  value: string,
  clientHeaders: Record<string, unknown> = {},
): Record<string, string> => {
  const headers: Record<string, string> = { 'user-agent': 'alazab-mcp-hub' };
  for (const [name, header] of Object.entries(clientHeaders)) {
    const key = name.toLowerCase();
    if (!CLIENT_HEADERS.has(key)) throw new VaultError(`Header not allowed: ${name.slice(0, 64)}`);
    if (typeof header !== 'string') throw new VaultError(`Header ${key} must be a string`);
    headers[key] = header;
  }
  const { placement } = scope;
  if (placement.type === 'bearer') headers.authorization = `Bearer ${value}`;
  else if (placement.type === 'basic') {
    headers.authorization = `Basic ${Buffer.from(value, 'utf8').toString('base64')}`;
  } else headers[placement.headerName.toLowerCase()] = `${placement.prefix ?? ''}${value}`;
  return headers;
};

/** Remove the secret, and its common encodings, from text that goes back to the AI client. */
export const redactSecret = (text: string, value: string): string => {
  const variants = new Set<string>();
  const parts = [value];
  // A Basic credential is `user:password`; services may echo the password alone.
  const colon = value.indexOf(':');
  if (colon !== -1 && value.length - colon - 1 >= MIN_SECRET_LENGTH) parts.push(value.slice(colon + 1));
  for (const part of parts) {
    const base64 = Buffer.from(part, 'utf8').toString('base64');
    for (const variant of [
      part,
      encodeURIComponent(part),
      JSON.stringify(part).slice(1, -1),
      base64,
      base64.replace(/=+$/, ''),
      Buffer.from(part, 'utf8').toString('base64url'),
      Buffer.from(part, 'utf8').toString('hex'),
    ]) {
      variants.add(variant);
    }
  }
  return [...variants]
    .sort((a, b) => b.length - a.length)
    .reduce((result, variant) => result.split(variant).join('[REDACTED]'), text);
};

/** A server may use a secret only when its own fixed URL is on an allowed host. */
export const canServerUse = (
  scope: SecretScope,
  config: { url?: string; command?: string },
): boolean => {
  if (!scope.allowInServers) return false;
  if (!config.url) return Boolean(config.command);
  try {
    const url = new URL(config.url);
    const host = url.hostname.replace(/^\[|\]$/g, '');
    const loopback = host === 'localhost' || (isIP(host) === 4 && host.startsWith('127.'));
    return (
      (url.protocol === 'https:' || (url.protocol === 'http:' && loopback)) &&
      scope.allowedHosts.includes(url.host)
    );
  } catch {
    return false;
  }
};
