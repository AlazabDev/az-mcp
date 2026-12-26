import React, { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Copy, KeyRound, Pencil, Plus, RefreshCw, Trash2 } from 'lucide-react';
import { apiDelete, apiGet, apiPut } from '@/utils/fetchInterceptor';
import SecretForm from './SecretForm';
import type { VaultData, VaultEntry } from './types';

const VaultPage: React.FC = () => {
  const { t, i18n } = useTranslation();
  const [data, setData] = useState<VaultData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<VaultEntry | 'new' | null>(null);
  const [copied, setCopied] = useState(false);

  const load = useCallback(async () => {
    const result = await apiGet('/alazab-vault');
    if (result?.success) {
      setData(result.data);
      setError(null);
    } else setError(result?.message || t('alazab.vault.loadFailed'));
  }, [t]);

  useEffect(() => {
    void load();
  }, [load]);

  const run = async (action: Promise<{ success?: boolean; message?: string }>) => {
    const result = await action;
    if (result?.success) await load();
    else setError(result?.message || t('alazab.vault.saveFailed'));
  };

  const remove = (name: string) => {
    if (window.confirm(t('alazab.vault.confirmRemove', { name }))) {
      void run(apiDelete(`/alazab-vault/secrets/${encodeURIComponent(name)}`));
    }
  };

  const formatTime = (value?: string) =>
    value
      ? new Date(value).toLocaleString(i18n.language, { dateStyle: 'medium', timeStyle: 'short' })
      : t('alazab.vault.never');
  const stateOf = (entry: VaultEntry) =>
    !entry.enabled
      ? 'disabled'
      : entry.expiresAt && Date.parse(entry.expiresAt) <= Date.now()
        ? 'expired'
        : 'ready';

  const endpoint = `${window.location.origin}/mcp-vault`;
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(endpoint);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  };

  const pending = data?.entries.filter((entry) => entry.status === 'requested') ?? [];
  const ready = data?.entries.filter((entry) => entry.status === 'ready') ?? [];
  const cell = 'px-3 py-2.5 text-start align-middle';

  const removeButton = (name: string) => (
    <button
      type="button"
      className="hub-btn"
      aria-label={`${t('alazab.vault.remove')} ${name}`}
      onClick={() => remove(name)}
    >
      <Trash2 size={14} />
    </button>
  );

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-semibold">
            <KeyRound size={22} aria-hidden="true" />
            {t('alazab.vault.title')}
          </h1>
          <p className="hub-sub mt-1">{t('alazab.vault.intro')}</p>
        </div>
        <div className="flex gap-2">
          <button type="button" className="hub-btn" onClick={() => void load()}>
            <RefreshCw size={14} /> {t('alazab.vault.refresh')}
          </button>
          <button type="button" className="hub-btn primary" onClick={() => setEditing('new')}>
            <Plus size={14} /> {t('alazab.vault.add')}
          </button>
        </div>
      </div>

      {error && (
        <p role="alert" className="text-sm text-red-600">
          {error}
        </p>
      )}

      {editing && (
        <SecretForm
          key={editing === 'new' ? 'new' : editing.name}
          entry={editing === 'new' ? null : editing}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            void load();
          }}
        />
      )}

      {data && (
        <>
          {pending.length > 0 && (
            <section className="hub-card hub-card-pad space-y-3">
              <h2 className="font-semibold">{t('alazab.vault.pending')}</h2>
              {pending.map((entry) => (
                <div key={entry.name} className="flex flex-wrap items-center justify-between gap-3">
                  <div className="min-w-0">
                    <code className="font-semibold">{entry.name}</code>
                    <p className="text-sm">{entry.description}</p>
                    <p className="hub-sub">
                      {t('alazab.vault.requestedBy', { actor: entry.requestedBy })}
                    </p>
                  </div>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      className="hub-btn primary"
                      onClick={() => setEditing(entry)}
                    >
                      {t('alazab.vault.fill')}
                    </button>
                    {removeButton(entry.name)}
                  </div>
                </div>
              ))}
            </section>
          )}

          <section className="hub-card overflow-x-auto">
            <h2 className="hub-card-pad font-semibold">{t('alazab.vault.secrets')}</h2>
            {ready.length === 0 ? (
              <p className="hub-sub px-4 pb-4">{t('alazab.vault.empty')}</p>
            ) : (
              <table className="w-full min-w-[640px] text-sm">
                <tbody>
                  {ready.map((entry) => (
                    <tr key={entry.name} className="border-t border-[var(--hub-line)]">
                      <td className={cell}>
                        <code className="font-semibold">{entry.name}</code>
                        <div className="hub-sub">{entry.description}</div>
                      </td>
                      <td className={cell} dir="ltr">
                        {entry.allowedHosts.join(', ')}
                      </td>
                      <td className={cell}>{t(`alazab.vault.${entry.access}`)}</td>
                      <td className={cell}>
                        <span className="hub-tag">{t(`alazab.vault.${stateOf(entry)}`)}</span>
                      </td>
                      <td className={cell}>
                        <div className="hub-sub">{t('alazab.vault.lastUsed')}</div>
                        {formatTime(entry.lastUsedAt)}
                      </td>
                      <td className={cell}>
                        <div className="flex justify-end gap-2">
                          <button
                            type="button"
                            className="hub-btn"
                            aria-label={`${t('alazab.vault.edit')} ${entry.name}`}
                            onClick={() => setEditing(entry)}
                          >
                            <Pencil size={14} />
                          </button>
                          {removeButton(entry.name)}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </section>

          <section className="hub-card hub-card-pad space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="font-semibold">{t('alazab.vault.mcpTitle')}</h2>
                <p className="hub-sub">{t('alazab.vault.mcpHint')}</p>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={data.mcpEnabled}
                aria-label={t('alazab.vault.mcpTitle')}
                className={data.mcpEnabled ? 'hub-btn primary' : 'hub-btn'}
                onClick={() =>
                  void run(apiPut('/alazab-vault/settings', { mcpEnabled: !data.mcpEnabled }))
                }
              >
                {t(data.mcpEnabled ? 'alazab.vault.mcpOn' : 'alazab.vault.mcpOff')}
              </button>
            </div>
            {data.mcpEnabled && (
              <div className="flex flex-wrap items-center gap-2">
                <code className="hub-tag break-all" dir="ltr">
                  {endpoint}
                </code>
                <button type="button" className="hub-btn" onClick={() => void copy()}>
                  <Copy size={14} /> {t(copied ? 'alazab.vault.copied' : 'alazab.vault.copy')}
                </button>
              </div>
            )}
          </section>

          <section className="hub-card overflow-x-auto">
            <h2 className="hub-card-pad font-semibold">{t('alazab.vault.usage')}</h2>
            {data.usage.length === 0 ? (
              <p className="hub-sub px-4 pb-4">{t('alazab.vault.noUsage')}</p>
            ) : (
              <table className="w-full min-w-[640px] text-sm">
                <thead>
                  <tr className="hub-sub">
                    {(['time', 'secret', 'client', 'request', 'outcome'] as const).map((key) => (
                      <th key={key} className={`${cell} font-medium`}>
                        {t(`alazab.vault.${key}`)}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {data.usage.slice(0, 50).map((use, index) => (
                    <tr key={`${use.at}-${index}`} className="border-t border-[var(--hub-line)]">
                      <td className={cell}>{formatTime(use.at)}</td>
                      <td className={cell}>
                        <code>{use.secret}</code>
                      </td>
                      <td className={cell}>{use.actor}</td>
                      <td className={`${cell} break-all`} dir="ltr">
                        {use.method} {use.host}
                        {use.path}
                      </td>
                      <td className={cell}>
                        {t(use.outcome === 'sent' ? 'alazab.vault.sent' : 'alazab.vault.failed')}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </section>
        </>
      )}
    </div>
  );
};

export default VaultPage;
