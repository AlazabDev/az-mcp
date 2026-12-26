import { handle } from '../http.js';
import { parseSecretName } from './policy.js';
import { deleteSecret, getVault, saveSecret } from './store.js';

export const readVault = handle(() => getVault());
export const putSecret = handle((req) => saveSecret({ ...req.body, name: req.params.name }));
export const removeSecret = handle((req) => deleteSecret(parseSecretName(req.params.name)));
