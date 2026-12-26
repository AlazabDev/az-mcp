import type { Request } from 'express';
import { AlazabError } from '../errors.js';
import { handle } from '../http.js';
import { getVault } from '../vault/store.js';
import { getServerStates } from './overview.js';
import {
  createWorkItem,
  deleteWorkItem,
  isAccessEnabled,
  listWorkItems,
  replyToWorkItem,
  setAccessEnabled,
} from './store.js';

const actorOf = (req: Request): string =>
  (req as Request & { user?: { username?: string } }).user?.username ?? 'admin';

export const readWork = handle(async () => {
  const [items, servers, vault, accessEnabled] = await Promise.all([
    listWorkItems(),
    getServerStates(),
    getVault(),
    isAccessEnabled(),
  ]);
  return {
    accessEnabled,
    items,
    servers,
    pendingSecrets: vault.entries
      .filter((entry) => entry.status === 'requested')
      .map(({ name, description }) => ({ name, description })),
  };
});
export const postWorkItem = handle((req) => createWorkItem(req.body ?? {}, 'user', actorOf(req)));
export const postWorkReply = handle((req) =>
  replyToWorkItem(req.params.id, req.body ?? {}, 'user', actorOf(req)),
);
export const removeWorkItem = handle((req) => deleteWorkItem(req.params.id));
export const readWorkAccess = handle(async () => ({ accessEnabled: await isAccessEnabled() }));
export const putWorkAccess = handle((req) => {
  if (typeof req.body?.accessEnabled !== 'boolean') {
    throw new AlazabError('accessEnabled must be a boolean');
  }
  return setAccessEnabled(req.body.accessEnabled);
});
