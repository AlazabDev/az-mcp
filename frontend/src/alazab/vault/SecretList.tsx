import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Check, Copy, FlaskConical, Pencil, Trash2 } from 'lucide-react';
import { apiPost } from '@/utils/fetchInterceptor';
import { copyText } from '@/utils/clipboard';
import type { SecretTest, VaultEntry } from './types';

const FILTERS = ['all', 'valid', 'rejected', 'review', 'unsupported', 'untested'] as const;
type Filter = (typeof FILTERS)[number];
const BATCH = 10;
const COLORS: Record<SecretTest['outcome'], string> = {
  valid: 'text-green-700 dark:text-green-400',
  limited: 'text-amber-700 dark:text-amber-400',
  rejected: 'text-red-600',
  unclear: 'text-amber-700 dark:text-amber-400',
  unsupported: 'hub-sub',
};

const groupOf = ({ lastTest }: VaultEntry): Filter => {
  if (!lastTest) return 'untested';
  const { outcome } = lastTest;
  return outcome === 'limited' || outcome === 'unclear' ? 'review' : outcome;
};
const stateOf = (entry: VaultEntry) =>
  !entry.enabled
    ? 'disabled'
    : entry.expiresAt && Date.parse(entry.expiresAt) <= Date.now()
      ? 'expired'
      : 'ready';

const SecretList: React.FC<{
  entries: VaultEntry[];
  onEdit: (entry: VaultEntry) => void;
  onRemove: (name: string) => void;
  onChanged: () => Promise<void>;
  formatTime: (value?: string) => string;
}> = ({ entries, onEdit, onRemove, onChanged, formatTime }) => {
  const { t } = useTranslation();
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<Filter>('all');
  const [progress, setProgress] = useState<{ names: string[]; done: number } | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const needle = query.trim().toLowerCase();
  const matching = entries.filter((entry) =>
    [entry.name, entry.description, ...entry.allowedHosts].some((text) =>
      text.toLowerCase().includes(needle),
    ),
  );
  const shown = matching.filter((entry) => filter === 'all' || groupOf(entry) === filter);

  const test = async (names: string[]) => {
    setError(null);
    for (let done = 0; done < names.length; done += BATCH) {
      setProgress({ names, done });
      const result = await apiPost('/alazab-vault/test', {
        names: names.slice(done, done + BATCH),
      });
      if (!result?.success) {
        setError(result?.message || t('alazab.vault.failed'));
        break;
      }
    }
    await onChanged();
    setProgress(null);
  };

  const copy = async (name: string) => {
    setError(null);
    const result = await apiPost(`/alazab-vault/secrets/${encodeURIComponent(name)}/copy`, {});
    if (!result?.success) {
      setError(result?.message || t('alazab.vault.failed'));
      return;
    }
    if (await copyText(result.data.value)) {
      setCopied(name);
      window.setTimeout(() => setCopied((current) => (current === name ? null : current)), 2000);
    } else setError(t('alazab.vault.copyFailed'));
    await onChanged();
  };

  const describeTest = ({ service, detail, at }: SecretTest) =>
    [
      service,
      detail && !detail.startsWith('HTTP') ? t(`alazab.vault.testDetail.${detail}`) : detail,
      formatTime(at),
    ]
      .filter(Boolean)
      .join(' · ');

  return (
    <section className="hub-card" data-testid="vault-secrets">
      <div className="hub-card-pad space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="font-semibold">
            {t('alazab.vault.secrets')} ({entries.length})
          </h2>
          <button
            type="button"
            className="hub-btn"
            disabled={progress !== null || shown.length === 0}
            onClick={() => void test(shown.map((entry) => entry.name))}
          >
            <FlaskConical size={14} />
            {progress && progress.names.length > 1
              ? t('alazab.vault.testing', { done: progress.done, total: progress.names.length })
              : `${t('alazab.vault.testAll')} (${shown.length})`}
          </button>
        </div>
        <input
          type="search"
          className="hub-input w-full"
          aria-label={t('alazab.vault.search')}
          placeholder={t('alazab.vault.search')}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
        <div className="flex flex-wrap gap-2">
          {FILTERS.map((item) => (
            <button
              key={item}
              type="button"
              className={item === filter ? 'hub-btn primary' : 'hub-btn'}
              aria-pressed={item === filter}
              onClick={() => setFilter(item)}
            >
              {t(`alazab.vault.filters.${item}`)} (
              {item === 'all'
                ? matching.length
                : matching.filter((entry) => groupOf(entry) === item).length}
              )
            </button>
          ))}
        </div>
        <p className="hub-sub">{t('alazab.vault.testHint')}</p>
        {error && (
          <p role="alert" className="text-sm text-red-600">
            {error}
          </p>
        )}
      </div>

      {shown.length === 0 && (
        <p className="hub-sub px-4 pb-4">
          {t(entries.length === 0 ? 'alazab.vault.empty' : 'alazab.vault.noMatch')}
        </p>
      )}
      <ul>
        {shown.map((entry) => {
          const { name, lastTest } = entry;
          const state = stateOf(entry);
          const busy = progress?.names.includes(name) ?? false;
          return (
            <li
              key={name}
              className="flex flex-wrap items-center justify-between gap-3 border-t border-[var(--hub-line)] px-4 py-3 text-sm"
            >
              <div className="min-w-0 flex-1 basis-64">
                <div className="flex flex-wrap items-center gap-2">
                  <code className="break-all font-semibold" dir="ltr">
                    {name}
                  </code>
                  {state !== 'ready' && (
                    <span className="hub-tag">{t(`alazab.vault.${state}`)}</span>
                  )}
                </div>
                <p className="hub-sub break-words">{entry.description}</p>
                <p className="hub-sub break-words">
                  <span dir="auto">
                    {entry.allowedHosts.join(', ') || t('alazab.vault.localOnly')}
                  </span>
                  {' · '}
                  {t(`alazab.vault.${entry.access}`)}
                  {' · '}
                  {t('alazab.vault.lastUsed')}: {formatTime(entry.lastUsedAt)}
                </p>
              </div>
              <div className="min-w-0 basis-48">
                <span
                  className={lastTest ? `font-semibold ${COLORS[lastTest.outcome]}` : 'hub-sub'}
                >
                  {t(
                    lastTest
                      ? `alazab.vault.tests.${lastTest.outcome}`
                      : 'alazab.vault.filters.untested',
                  )}
                </span>
                {lastTest && lastTest.outcome !== 'unsupported' && (
                  <p className="hub-sub break-words">{describeTest(lastTest)}</p>
                )}
                {lastTest?.outcome === 'unsupported' && lastTest.detail && (
                  <p className="hub-sub">{t(`alazab.vault.testDetail.${lastTest.detail}`)}</p>
                )}
              </div>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  className="hub-btn"
                  aria-label={`${t('alazab.vault.test')} ${name}`}
                  disabled={progress !== null}
                  onClick={() => void test([name])}
                >
                  <FlaskConical size={14} className={busy ? 'animate-pulse' : undefined} />
                  {t('alazab.vault.test')}
                </button>
                <button
                  type="button"
                  className="hub-btn"
                  aria-label={`${t('alazab.vault.copy')} ${name}`}
                  onClick={() => void copy(name)}
                >
                  {copied === name ? <Check size={14} /> : <Copy size={14} />}
                  {t(copied === name ? 'alazab.vault.copied' : 'alazab.vault.copy')}
                </button>
                <button
                  type="button"
                  className="hub-btn"
                  aria-label={`${t('alazab.vault.edit')} ${name}`}
                  onClick={() => onEdit(entry)}
                >
                  <Pencil size={14} />
                </button>
                <button
                  type="button"
                  className="hub-btn"
                  aria-label={`${t('alazab.vault.remove')} ${name}`}
                  onClick={() => onRemove(name)}
                >
                  <Trash2 size={14} />
                </button>
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
};

export default SecretList;
