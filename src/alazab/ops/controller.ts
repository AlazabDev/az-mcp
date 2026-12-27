import type { NextFunction, Request, Response } from 'express';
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

/**
 * Deciding needs a person signed in on the dashboard. An API key is a credential that an AI client
 * could hold, so it can never approve a change or raise an access level.
 */
export const requireSignedInPerson = (req: Request, res: Response, next: NextFunction): void => {
  const via = (req as Request & { authVia?: string }).authVia;
  if (via === 'jwt' || via === 'sso') return next();
  res.status(403).json({ success: false, message: 'Sign in on the dashboard to do this' });
};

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
  if (typeof req.body?.accessEnabled !== 'boolean') throw new AlazabError('accessEnabled must be a boolean');
  return setOpsEnabled(req.body.accessEnabled, actorOf(req));
});
export const putOpsLevel = handle((req) => setLevel(req.params.id, req.body?.level, actorOf(req)));
// The administrator may check a server that is switched off for AI clients.
export const checkOpsServer = handle((req) => readServer(req.params.id, { op: 'health' }, actorOf(req), false));
export const decideOpsRequest = handle((req) => {
  if (typeof req.body?.approve !== 'boolean') throw new AlazabError('approve must be a boolean');
  return decideRequest(req.params.id, req.body.approve, actorOf(req));
});
