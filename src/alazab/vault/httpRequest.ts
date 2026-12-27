import { Agent, fetch } from 'undici';
import { UnsafeUrlError, assertSafeUrl, createSafeLookup } from '../../utils/ssrf.js';
import { VaultError, buildRequestHeaders, checkRequestTarget, redactSecret } from './policy.js';
import { openSecret, recordUsage } from './store.js';

const TIMEOUT_MS = 30_000;
const MAX_RESPONSE_BYTES = 256 * 1024;
const MAX_BODY_LENGTH = 256 * 1024;

// The address that was checked is the address that is dialed.
const dispatcher = new Agent({ connect: { lookup: createSafeLookup() } });

export interface VaultHttpInput {
  secret: string;
  method?: string;
  url: string;
  headers?: Record<string, unknown>;
  body?: string;
}

const readLimited = async (body: AsyncIterable<Uint8Array> | null) => {
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of body ?? []) {
    size += chunk.length;
    if (size > MAX_RESPONSE_BYTES) return { text: undefined };
    chunks.push(chunk);
  }
  return { text: Buffer.concat(chunks).toString('utf8') };
};

/** Send one HTTPS request with a vault secret and return the redacted response. */
export const vaultHttpRequest = async (
  input: VaultHttpInput,
  actor: string,
  send: typeof fetch = fetch,
) => {
  const method = (input.method ?? 'GET').toUpperCase();
  const { scope, value } = await openSecret(input.secret);
  const url = checkRequestTarget(scope, method, input.url);
  const headers = buildRequestHeaders(scope, value, input.headers);
  if (input.body !== undefined && (method === 'GET' || method === 'HEAD')) {
    throw new VaultError('GET and HEAD requests cannot have a body');
  }
  if ((input.body?.length ?? 0) > MAX_BODY_LENGTH) throw new VaultError('The body is too large');

  // Recorded before sending, so a request can never leave without a trace.
  const usage = {
    secret: scope.name,
    actor,
    method,
    host: url.host,
    path: url.pathname.slice(0, 300),
  };
  await recordUsage({ ...usage, outcome: 'sent' });
  try {
    await assertSafeUrl(url.href);
    const response = await send(url.href, {
      method,
      headers,
      body: input.body,
      dispatcher,
      // A redirect could carry the secret to another host, so it is only reported.
      redirect: 'manual',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const { text } = await readLimited(response.body as AsyncIterable<Uint8Array> | null);
    return {
      status: response.status,
      contentType: response.headers.get('content-type') ?? undefined,
      ...(response.headers.get('location')
        ? { redirectNotFollowed: redactSecret(response.headers.get('location')!, value) }
        : {}),
      ...(text === undefined
        ? {
            error: `The response is larger than ${MAX_RESPONSE_BYTES} bytes; ask for a smaller page`,
          }
        : { body: redactSecret(text, value) }),
    };
  } catch (error) {
    if (error instanceof VaultError) throw error;
    // Transport errors can quote request details, so only the category is reported.
    const reason =
      error instanceof UnsafeUrlError
        ? 'the host is unknown or resolves to a private address'
        : (error as Error).name === 'TimeoutError'
          ? 'the service did not answer in time'
          : 'the connection failed';
    await recordUsage({ ...usage, outcome: 'failed' });
    throw new VaultError(`Request failed: ${reason}`, 502);
  }
};
