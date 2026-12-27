import type { ServerConfig } from '../../types/index.js';
import { logger } from '../../utils/logger.js';
import { canServerUse } from './policy.js';
import { listUsable } from './store.js';

const PREFIX = 'VAULT_';

/**
 * Values for the ${VAULT_NAME} references a server configuration contains.
 * Only referenced secrets are returned, so a stdio process never inherits others.
 */
export const getReferencedVaultValues = async (
  config: ServerConfig,
): Promise<Record<string, string>> => {
  // References are honored only where a value stays private: env, headers and the OAuth client
  // secret. Other fields (description, url, args) can be displayed or logged after expansion, so
  // a configuration that mentions a vault variable there gets no secrets at all.
  const { env, headers, oauth, ...rest } = config;
  const { clientSecret, ...oauthRest } = oauth ?? {};
  const text = JSON.stringify([env, headers, clientSecret]);
  if (!text.includes(PREFIX)) return {};
  if (JSON.stringify([rest, oauthRest]).includes(PREFIX)) {
    logger.warn(
      '[vault] secrets may be referenced only in env, headers and the OAuth client secret',
    );
    return {};
  }
  const referenced = new Set(
    [...text.matchAll(/\$\{(VAULT_[A-Z][A-Z0-9_]*)\}/g)].map((match) => match[1]),
  );
  if (referenced.size === 0) return {};
  const values: Record<string, string> = {};
  try {
    for (const { scope, open } of await listUsable()) {
      const variable = `${PREFIX}${scope.name}`;
      if (referenced.has(variable) && canServerUse(scope, config)) values[variable] = await open();
    }
  } catch {
    logger.error('[vault] secrets could not be opened for a server configuration');
  }
  for (const variable of referenced) {
    if (!(variable in values)) logger.warn(`[vault] ${variable} is not available to this server`);
  }
  return values;
};
