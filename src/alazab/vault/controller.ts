import type { Request } from 'express';
import { AlazabError } from '../errors.js';
import { handle } from '../http.js';
import { parseSecretName } from './policy.js';
import { testSecret } from './probe.js';
import { deleteSecret, getVault, revealSecret, saveSecret } from './store.js';

export const readVault = handle(() => getVault());
export const putSecret = handle((req) => saveSecret({ ...req.body, name: req.params.name }));
export const removeSecret = handle((req) => deleteSecret(parseSecretName(req.params.name)));

const actorOf = (req: Request): string =>
  `${(req as Request & { user?: { username?: string } }).user?.username ?? 'admin'} (dashboard)`;
/** The value goes to the signed-in administrator, and the vault records who took it. */
export const copySecret = handle((req) =>
  revealSecret(parseSecretName(req.params.name), actorOf(req)),
);
/** Up to ten names at once, so testing a full vault stays far below the hub's request limit. */
export const testStoredSecrets = handle(async (req) => {
  const names: unknown = req.body?.names;
  if (!Array.isArray(names) || names.length < 1 || names.length > 10) {
    throw new AlazabError('names must be a list of 1 to 10 secrets');
  }
  const parsed = [...new Set(names.map(parseSecretName))];
  return Object.fromEntries(
    await Promise.all(parsed.map(async (name) => [name, await testSecret(name)] as const)),
  );
});
