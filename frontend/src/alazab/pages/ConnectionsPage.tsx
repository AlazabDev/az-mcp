import React, { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { Check, Copy } from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import { useServerContext } from '@/contexts/ServerContext';
import { useGroupData } from '@/hooks/useGroupData';
import { apiGet, apiPut } from '@/utils/fetchInterceptor';
import { getBasePath } from '@/utils/runtime';

export const Address: React.FC<{ url: string }> = ({ url }) => {
  const { t } = useTranslation();
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  };
  return (
    <div className="flex flex-wrap items-center gap-2">
      <code className="hub-tag h-auto break-all py-1" dir="ltr">
        {url}
      </code>
      <button type="button" className="hub-btn" onClick={() => void copy()}>
        {copied ? <Check size={14} /> : <Copy size={14} />}
        {t(copied ? 'alazab.connect.copied' : 'alazab.connect.copy')}
      </button>
    </div>
  );
};

const ConnectionsPage: React.FC = () => {
  const { t } = useTranslation();
  const { auth } = useAuth();
  const isAdmin = Boolean(auth.user?.isAdmin);
  const { groups, error: groupsError } = useGroupData();
  const { allServers, error: serversError } = useServerContext();
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [target, setTarget] = useState('');
  const root = useMemo(
    () => `${window.location.origin}${getBasePath().replace(/\/$/, '')}`,
    [],
  );

  useEffect(() => {
    if (!isAdmin) return;
    void apiGet('/alazab-work/access').then((result) => {
      if (result?.success) setEnabled(result.data.accessEnabled);
      else setError(result?.message || t('alazab.connect.failed'));
    });
  }, [isAdmin, t]);

  const toggle = async () => {
    const result = await apiPut('/alazab-work/access', { accessEnabled: !enabled });
    if (result?.success) {
      setEnabled(!enabled);
      setError(null);
    } else setError(result?.message || t('alazab.connect.failed'));
  };

  const problem = error || groupsError || serversError;
  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <header>
        <h1 className="hub-h1">{t('alazab.connect.title')}</h1>
        <p className="hub-sub">{t('alazab.connect.intro')}</p>
      </header>
      {problem && (
        <p role="alert" className="text-sm text-red-600">
          {problem}
        </p>
      )}

      {isAdmin && enabled !== null && (
        <section className="hub-card hub-card-pad space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0 flex-1">
              <h2 className="font-semibold">{t('alazab.connect.workTitle')}</h2>
              <p className="hub-sub">{t('alazab.connect.workHint')}</p>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={enabled}
              aria-label={t('alazab.connect.workTitle')}
              className={enabled ? 'hub-btn primary' : 'hub-btn'}
              onClick={() => void toggle()}
            >
              {t(enabled ? 'alazab.connect.on' : 'alazab.connect.off')}
            </button>
          </div>
          {enabled && (
            <>
              <Address url={`${root}/mcp-work`} />
              <ol className="list-decimal space-y-1.5 ps-5 text-sm">
                <li>{t('alazab.connect.step1')}</li>
                <li>{t('alazab.connect.step2')}</li>
                <li>{t('alazab.connect.step3')}</li>
              </ol>
            </>
          )}
        </section>
      )}

      <section className="hub-card hub-card-pad space-y-4">
        <div>
          <h2 className="font-semibold">{t('alazab.connect.serversTitle')}</h2>
          <p className="hub-sub">{t('alazab.connect.serversHint')}</p>
        </div>
        <select
          aria-label={t('alazab.connect.choose')}
          className="hub-input max-w-lg"
          value={target}
          onChange={(event) => setTarget(event.target.value)}
        >
          <option value="">{t('alazab.connect.choose')}</option>
          {groups.length > 0 && (
            <optgroup label={t('alazab.connect.groups')}>
              {groups.map((group) => (
                <option key={group.id} value={group.name}>
                  {group.name}
                </option>
              ))}
            </optgroup>
          )}
          {allServers.length > 0 && (
            <optgroup label={t('alazab.connect.servers')}>
              {allServers.map((server) => (
                <option key={server.name} value={server.name}>
                  {server.name}
                </option>
              ))}
            </optgroup>
          )}
        </select>
        {target && <Address key={target} url={`${root}/mcp/${encodeURIComponent(target)}`} />}
        <div className="flex flex-wrap gap-2">
          <Link to="/servers" className="hub-btn">
            {t('alazab.connect.servers')}
          </Link>
          <Link to="/groups" className="hub-btn">
            {t('alazab.connect.groups')}
          </Link>
        </div>
      </section>
    </div>
  );
};

export default ConnectionsPage;
