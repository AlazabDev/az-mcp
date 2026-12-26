import type { NextFunction, Request, Response } from 'express';
import config from '../../config/index.js';
import { getSystemConfigDao } from '../../dao/index.js';
import { CredentialBindingError } from '../../utils/credentialTemplate.js';
import { logger } from '../../utils/logger.js';
import { VaultError, parseSecretName } from './policy.js';
import { deleteSecret, getVault, saveSecret, setVaultMcpEnabled } from './store.js';

const handle =
  (action: (req: Request) => Promise<unknown>) =>
  async (req: Request, res: Response): Promise<void> => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      res.json({ success: true, data: (await action(req)) ?? null });
    } catch (error) {
      if (error instanceof VaultError) {
        res.status(error.status).json({ success: false, message: error.message });
      } else if (error instanceof CredentialBindingError) {
        res.status(500).json({ success: false, message: error.message });
      } else {
        logger.error('[vault] request failed', (error as Error).name);
        res.status(500).json({ success: false, message: 'The vault request failed' });
      }
    }
  };

/** The vault is unavailable while dashboard authentication is off, and in read-only mode for writes. */
export const requireVaultAvailable = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  const systemConfig = await getSystemConfigDao().get();
  if (systemConfig?.routing?.skipAuth === true) {
    res.status(403).json({ success: false, message: 'Turn dashboard authentication on to use the vault' });
    return;
  }
  if (config.readonly && req.method !== 'GET') {
    res.status(403).json({ success: false, message: 'The hub is in read-only mode' });
    return;
  }
  next();
};

export const readVault = handle(() => getVault());
export const putSecret = handle((req) => saveSecret({ ...req.body, name: req.params.name }));
export const removeSecret = handle((req) => deleteSecret(parseSecretName(req.params.name)));
export const putVaultSettings = handle((req) => {
  if (typeof req.body?.mcpEnabled !== 'boolean') throw new VaultError('mcpEnabled must be a boolean');
  return setVaultMcpEnabled(req.body.mcpEnabled);
});
