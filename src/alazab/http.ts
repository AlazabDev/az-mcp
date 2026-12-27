import type { NextFunction, Request, Response } from 'express';
import config from '../config/index.js';
import { getSystemConfigDao } from '../dao/index.js';
import { CredentialBindingError } from '../utils/credentialTemplate.js';
import { logger } from '../utils/logger.js';
import { AlazabError } from './errors.js';

/** JSON handler: safe messages only, and nothing cached. */
export const handle =
  (action: (req: Request) => Promise<unknown>) =>
  async (req: Request, res: Response): Promise<void> => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      res.json({ success: true, data: (await action(req)) ?? null });
    } catch (error) {
      if (error instanceof AlazabError) {
        res.status(error.status).json({ success: false, message: error.message });
      } else if (error instanceof CredentialBindingError) {
        res.status(500).json({ success: false, message: error.message });
      } else {
        logger.error('[alazab] request failed', (error as Error).name);
        res.status(500).json({ success: false, message: 'The request failed' });
      }
    }
  };

/** These routes are unavailable while dashboard authentication is off, and in read-only mode for writes. */
export const requireAuthenticatedHub = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  const systemConfig = await getSystemConfigDao().get();
  if (systemConfig?.routing?.skipAuth === true) {
    res
      .status(403)
      .json({ success: false, message: 'Turn dashboard authentication on to use this page' });
    return;
  }
  if (config.readonly && req.method !== 'GET') {
    res.status(403).json({ success: false, message: 'The hub is in read-only mode' });
    return;
  }
  next();
};

/**
 * Some actions need a person signed in on the dashboard. An API key is a credential that an AI
 * client could hold, so it can never approve a change, raise an access level or copy a secret.
 */
export const requireSignedInPerson = (req: Request, res: Response, next: NextFunction): void => {
  const via = (req as Request & { authVia?: string }).authVia;
  if (via === 'jwt' || via === 'sso') return next();
  res.status(403).json({ success: false, message: 'Sign in on the dashboard to do this' });
};
