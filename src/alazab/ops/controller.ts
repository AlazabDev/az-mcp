import type { Request } from 'express';
import { AlazabError } from '../errors.js';
import { handle } from '../http.js';
import { readAudit } from './audit.js';
import {
  decideRequest,
  isOpsEnabled,
  listRequests,
  listServers,
  readServer,
  setLevel,
  setOpsEnabled,
} from './store.js';

const actorOf = (req: Request): string =>
  `${(req as Request & { user?: { username?: string } }).user?.username ?? 'admin'} (dashboard)`;

export const readOps = handle(async () => {
  const [accessEnabled, servers, requests, log] = await Promise.all([
    isOpsEnabled(),
    listServers(),
    listRequests(),
    readAudit(50),
  ]);
  return { accessEnabled, servers, requests: requests.slice(0, 50), log };
});
export const putOpsAccess = handle((req) => {
  if (typeof req.body?.accessEnabled !== 'boolean')
    throw new AlazabError('accessEnabled must be a boolean');
  return setOpsEnabled(req.body.accessEnabled, actorOf(req));
});
export const putOpsLevel = handle((req) => setLevel(req.params.id, req.body?.level, actorOf(req)));
// The administrator may check a server that is switched off for AI clients.
export const checkOpsServer = handle((req) =>
  readServer(req.params.id, { op: 'health' }, actorOf(req), false),
);
export const decideOpsRequest = handle((req) => {
  if (typeof req.body?.approve !== 'boolean') throw new AlazabError('approve must be a boolean');
  return decideRequest(req.params.id, req.body.approve, actorOf(req));
});
