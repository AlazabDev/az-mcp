import { Agent, fetch } from 'undici';
import { assertSafeUrl, createSafeLookup } from '../../utils/ssrf.js';
import { openStored, saveTest, type SecretTest, type TestOutcome } from './store.js';

const TIMEOUT_MS = 15_000;
const MAX_BODY = 64 * 1024;
const dispatcher = new Agent({ connect: { lookup: createSafeLookup() } });

interface Answer {
  status: number;
  /** Start of the body, only to tell a wrong key from a limited one. It never leaves this file. */
  body: string;
}
interface Probe {
  service: string;
  url: string;
  headers?: Record<string, string>;
  /** For services whose status code alone is misleading. */
  judge?: (answer: Answer) => TestOutcome | undefined;
}

const bearer = (value: string) => ({ authorization: `Bearer ${value}` });
const when =
  (pattern: RegExp, outcome: TestOutcome) =>
  ({ body }: Answer) =>
    pattern.test(body) ? outcome : undefined;

/** Project address written inside a Supabase key. */
const supabaseHost = (value: string): string | undefined => {
  try {
    const { iss, ref } = JSON.parse(Buffer.from(value.split('.')[1], 'base64url').toString('utf8'));
    return iss === 'supabase' && /^[a-z]{20}$/.test(ref) ? `${ref}.supabase.co` : undefined;
  } catch {
    return undefined;
  }
};

type Rule = (name: string, value: string) => Probe | undefined;
const rule =
  (matches: (name: string, value: string) => boolean, build: (value: string) => Probe): Rule =>
  (name, value) =>
    matches(name, value) ? build(value) : undefined;

/**
 * One harmless read per service. The address is fixed here and chosen from the shape of the key
 * first, so a secret is only ever shown to the company that issued it.
 */
const RULES: readonly Rule[] = [
  rule(
    (_n, v) => /^(gh[opsu]_|github_pat_)\w{20,}$/.test(v),
    (v) => ({
      service: 'GitHub',
      url: 'https://api.github.com/rate_limit',
      headers: bearer(v),
    }),
  ),
  rule(
    (_n, v) => v.startsWith('sk-ant-'),
    (v) => ({
      service: 'Anthropic',
      url: 'https://api.anthropic.com/v1/models',
      headers: { 'x-api-key': v, 'anthropic-version': '2023-06-01' },
    }),
  ),
  rule(
    (_n, v) => v.startsWith('sk-or-'),
    (v) => ({
      service: 'OpenRouter',
      url: 'https://openrouter.ai/api/v1/key',
      headers: bearer(v),
    }),
  ),
  rule(
    (n, v) => v.startsWith('sk-') && n.includes('DEEPSEEK'),
    (v) => ({
      service: 'DeepSeek',
      url: 'https://api.deepseek.com/models',
      headers: bearer(v),
    }),
  ),
  rule(
    (n, v) =>
      /^sk-(proj|svcacct|admin)-/.test(v) || (v.startsWith('sk-') && /OPENAI|ASSISTANTS/.test(n)),
    (v) => ({
      service: 'OpenAI',
      url: 'https://api.openai.com/v1/models',
      headers: bearer(v),
      judge: when(/missing scopes|insufficient permissions/i, 'limited'),
    }),
  ),
  rule(
    (_n, v) => v.startsWith('gsk_'),
    (v) => ({
      service: 'Groq',
      url: 'https://api.groq.com/openai/v1/models',
      headers: bearer(v),
    }),
  ),
  rule(
    (_n, v) => v.startsWith('hf_'),
    (v) => ({
      service: 'Hugging Face',
      url: 'https://huggingface.co/api/whoami-v2',
      headers: bearer(v),
    }),
  ),
  rule(
    (n, v) => v.startsWith('AIza') && /GEMINI|GOOGLE|GENAI/.test(n),
    (v) => ({
      service: 'Google Gemini',
      url: 'https://generativelanguage.googleapis.com/v1beta/models?pageSize=1',
      headers: { 'x-goog-api-key': v },
      judge: when(/API_KEY_INVALID|API key expired/i, 'rejected'),
    }),
  ),
  rule(
    (_n, v) => /^EAA\w{20,}$/.test(v),
    (v) => ({
      service: 'Meta',
      url: 'https://graph.facebook.com/me?fields=id',
      headers: bearer(v),
      judge: when(/"code"\s*:\s*190\b/, 'rejected'),
    }),
  ),
  rule(
    (_n, v) => /^\d{8,12}:[\w-]{30,}$/.test(v),
    (v) => ({
      service: 'Telegram',
      // Telegram accepts the token only in the path; the URL is never logged or returned.
      url: `https://api.telegram.org/bot${v}/getMe`,
      judge: ({ status }) => (status === 404 ? 'rejected' : undefined),
    }),
  ),
  rule(
    (_n, v) => /^[rs]k_(live|test)_/.test(v),
    (v) => ({
      service: 'Stripe',
      url: 'https://api.stripe.com/v1/balance',
      headers: bearer(v),
    }),
  ),
  rule(
    (_n, v) => /^xox[abpr]-/.test(v),
    (v) => ({
      service: 'Slack',
      url: 'https://slack.com/api/auth.test',
      headers: bearer(v),
      judge: ({ body }) => (/"ok"\s*:\s*true/.test(body) ? 'valid' : 'rejected'),
    }),
  ),
  rule(
    (_n, v) => v.startsWith('SG.'),
    (v) => ({
      service: 'SendGrid',
      url: 'https://api.sendgrid.com/v3/scopes',
      headers: bearer(v),
    }),
  ),
  rule(
    (n, v) => v.startsWith('re_') && n.includes('RESEND'),
    (v) => ({
      service: 'Resend',
      url: 'https://api.resend.com/domains',
      headers: bearer(v),
      // A key that may only send mail is refused here although it works.
      judge: (answer) =>
        when(/restricted_api_key/, 'limited')(answer) ??
        when(/invalid_api_key|API key is invalid/i, 'rejected')(answer),
    }),
  ),
  rule(
    (_n, v) => v.startsWith('npm_'),
    (v) => ({
      service: 'npm',
      url: 'https://registry.npmjs.org/-/whoami',
      headers: bearer(v),
    }),
  ),
  rule(
    (n, v) => /ELEVEN/.test(n) && v.startsWith('sk_'),
    (v) => ({
      service: 'ElevenLabs',
      url: 'https://api.elevenlabs.io/v1/user',
      headers: { 'xi-api-key': v },
      judge: when(/missing_permissions/, 'limited'),
    }),
  ),
  rule(
    (n) => /^VERCEL(_API)?_TOKEN/.test(n),
    (v) => ({
      service: 'Vercel',
      url: 'https://api.vercel.com/v2/user',
      headers: bearer(v),
      judge: when(/"invalidToken"\s*:\s*true/, 'rejected'),
    }),
  ),
  rule(
    (n) => /^(CLOUDFLARE|CF)_API_TOKEN/.test(n),
    (v) => ({
      service: 'Cloudflare',
      url: 'https://api.cloudflare.com/client/v4/user/tokens/verify',
      headers: bearer(v),
      // Tokens owned by an account, not a user, are refused at this address although they work.
      judge: ({ status }) => (status >= 400 && status < 500 ? 'unclear' : undefined),
    }),
  ),
  rule(
    (_n, v) => v.startsWith('sbp_'),
    (v) => ({
      service: 'Supabase',
      url: 'https://api.supabase.com/v1/projects',
      headers: bearer(v),
    }),
  ),
  (_name, value) => {
    const host = value.startsWith('eyJ') ? supabaseHost(value) : undefined;
    return host
      ? {
          service: `Supabase (${host.slice(0, 20)})`,
          url: `https://${host}/auth/v1/settings`,
          headers: { apikey: value },
        }
      : undefined;
  },
];

export const findProbe = (name: string, value: string): Probe | undefined => {
  for (const match of RULES) {
    const probe = match(name, value);
    if (probe) return probe;
  }
  return undefined;
};

export const judgeAnswer = (probe: Probe, answer: Answer): TestOutcome => {
  const special = probe.judge?.(answer);
  if (special) return special;
  if (answer.status >= 200 && answer.status < 300) return 'valid';
  if (answer.status === 401) return 'rejected';
  if (answer.status === 403) return 'limited';
  return 'unclear';
};

const readStart = async (body: AsyncIterable<Uint8Array> | null): Promise<string> => {
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of body ?? []) {
    chunks.push(chunk);
    size += chunk.length;
    if (size >= MAX_BODY) break;
  }
  return Buffer.concat(chunks).toString('utf8').slice(0, MAX_BODY);
};

/** Ask the issuing service whether a stored secret works, and keep the result next to it. */
export const testSecret = async (name: string, send: typeof fetch = fetch): Promise<SecretTest> => {
  const { entry, value } = await openStored(name);
  const at = new Date().toISOString();
  const probe = findProbe(name, value);
  if (!probe) return saveTest(entry, { at, outcome: 'unsupported' });
  const { service } = probe;
  const { host } = new URL(probe.url);
  // The administrator's list of hosts also holds for tests.
  if (entry.allowedHosts.length > 0 && !entry.allowedHosts.includes(host)) {
    return saveTest(entry, { at, outcome: 'unsupported', service, detail: 'host' });
  }
  try {
    // A header cannot carry a line break; such a value was damaged when it was saved.
    if (/[^\x21-\x7e]/.test(value))
      return saveTest(entry, { at, outcome: 'rejected', service, detail: 'characters' });
    await assertSafeUrl(`https://${host}/`);
    const response = await send(probe.url, {
      headers: { 'user-agent': 'alazab-mcp-hub', accept: 'application/json', ...probe.headers },
      dispatcher,
      redirect: 'manual',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const body = await readStart(response.body as AsyncIterable<Uint8Array> | null);
    const outcome = judgeAnswer(probe, { status: response.status, body });
    return await saveTest(entry, { at, outcome, service, detail: `HTTP ${response.status}` });
  } catch {
    // The error can quote the URL, and with Telegram that is the token itself.
    return saveTest(entry, { at, outcome: 'unclear', service, detail: 'connection' });
  }
};
