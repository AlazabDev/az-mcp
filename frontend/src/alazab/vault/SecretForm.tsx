import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { apiPut } from '@/utils/fetchInterceptor';
import type { VaultEntry } from './types';

interface SecretFormProps {
  entry: VaultEntry | null;
  onClose: () => void;
  onSaved: () => void;
}

const SecretForm: React.FC<SecretFormProps> = ({ entry, onClose, onSaved }) => {
  const { t } = useTranslation();
  const [name, setName] = useState(entry?.name ?? '');
  const [description, setDescription] = useState(entry?.description ?? '');
  const [value, setValue] = useState('');
  const [hosts, setHosts] = useState((entry?.allowedHosts ?? []).join('\n'));
  const [placement, setPlacement] = useState(entry?.placement.type ?? 'bearer');
  const [headerName, setHeaderName] = useState(entry?.placement.headerName ?? '');
  const [access, setAccess] = useState(entry?.access ?? 'read');
  const [allowInServers, setAllowInServers] = useState(entry?.allowInServers ?? false);
  const [enabled, setEnabled] = useState(entry?.status === 'ready' ? entry.enabled : true);
  const [expires, setExpires] = useState(entry?.expiresAt?.slice(0, 10) ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    const result = await apiPut(`/alazab-vault/secrets/${encodeURIComponent(name)}`, {
      description,
      value,
      allowedHosts: hosts.split(/[\s,]+/).filter(Boolean),
      placement:
        placement === 'header'
          ? { type: placement, headerName, prefix: entry?.placement.prefix }
          : { type: placement },
      access,
      allowInServers,
      enabled,
      expiresAt: expires ? `${expires}T23:59:59Z` : undefined,
    });
    setBusy(false);
    if (result?.success) {
      setValue('');
      onSaved();
    } else setError(result?.message || t('alazab.vault.saveFailed'));
  };

  const field = 'block space-y-1.5 text-sm';
  return (
    <form
      onSubmit={submit}
      autoComplete="off"
      className="hub-card hub-card-pad space-y-4"
      data-testid="vault-form"
    >
      <div className="grid gap-4 md:grid-cols-2">
        <label className={field}>
          <span>{t('alazab.vault.name')}</span>
          <input
            className="hub-input w-full font-mono"
            dir="ltr"
            required
            readOnly={Boolean(entry)}
            placeholder="GITHUB_TOKEN"
            value={name}
            onChange={(event) =>
              setName(event.target.value.toUpperCase().replace(/[^A-Z0-9_]/g, '_'))
            }
          />
        </label>
        <label className={field}>
          <span>{t('alazab.vault.description')}</span>
          <input
            className="hub-input w-full"
            maxLength={300}
            value={description}
            onChange={(event) => setDescription(event.target.value)}
          />
        </label>
        <label className={field}>
          <span>{t('alazab.vault.value')}</span>
          <input
            className="hub-input w-full font-mono"
            dir="ltr"
            type="password"
            autoComplete="new-password"
            required={!entry?.hasValue}
            value={value}
            onChange={(event) => setValue(event.target.value)}
          />
          {entry?.hasValue && (
            <span className="hub-sub block">
              {t('alazab.vault.valueKeep')}. {t('alazab.vault.valueAgain')}
            </span>
          )}
        </label>
        <label className={field}>
          <span>{t('alazab.vault.expires')}</span>
          <input
            className="hub-input w-full"
            type="date"
            value={expires}
            onChange={(event) => setExpires(event.target.value)}
          />
        </label>
        <label className={field}>
          <span>{t('alazab.vault.hosts')}</span>
          <textarea
            className="hub-input h-20 w-full py-2 font-mono"
            dir="ltr"
            required={!allowInServers}
            placeholder="api.github.com"
            value={hosts}
            onChange={(event) => setHosts(event.target.value)}
          />
          <span className="hub-sub block">{t('alazab.vault.hostsHint')}</span>
          {entry?.status === 'requested' && entry.allowedHosts.length > 0 && (
            <strong className="block text-xs">{t('alazab.vault.hostsSuggested')}</strong>
          )}
        </label>
        <div className="space-y-4">
          <label className={field}>
            <span>{t('alazab.vault.placement')}</span>
            <select
              className="hub-input w-full"
              value={placement}
              onChange={(event) => setPlacement(event.target.value as typeof placement)}
            >
              <option value="bearer">{t('alazab.vault.bearer')}</option>
              <option value="basic">{t('alazab.vault.basic')}</option>
              <option value="header">{t('alazab.vault.header')}</option>
            </select>
          </label>
          {placement === 'header' && (
            <label className={field}>
              <span>{t('alazab.vault.headerName')}</span>
              <input
                className="hub-input w-full font-mono"
                dir="ltr"
                required
                placeholder="X-Api-Key"
                value={headerName}
                onChange={(event) => setHeaderName(event.target.value)}
              />
            </label>
          )}
          <label className={field}>
            <span>{t('alazab.vault.access')}</span>
            <select
              className="hub-input w-full"
              value={access}
              onChange={(event) => setAccess(event.target.value as typeof access)}
            >
              <option value="read">{t('alazab.vault.read')}</option>
              <option value="write">{t('alazab.vault.write')}</option>
            </select>
          </label>
        </div>
      </div>
      <label className="flex items-start gap-2 text-sm">
        <input
          type="checkbox"
          className="mt-1"
          checked={allowInServers}
          onChange={(event) => setAllowInServers(event.target.checked)}
        />
        <span>
          {t('alazab.vault.servers', { reference: `\u2066\${VAULT_${name || 'NAME'}}\u2069` })}
          <span className="hub-sub block">{t('alazab.vault.serversHint')}</span>
        </span>
      </label>
      <label className="flex items-center gap-2 text-sm">
        <input
          type="checkbox"
          checked={enabled}
          onChange={(event) => setEnabled(event.target.checked)}
        />
        {t('alazab.vault.enabled')}
      </label>
      {error && (
        <p role="alert" className="text-sm text-red-600">
          {error}
        </p>
      )}
      <div className="flex gap-2">
        <button type="submit" className="hub-btn primary" disabled={busy}>
          {t('alazab.vault.save')}
        </button>
        <button type="button" className="hub-btn" onClick={onClose}>
          {t('alazab.vault.cancel')}
        </button>
      </div>
    </form>
  );
};

export default SecretForm;
