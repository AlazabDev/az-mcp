import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { RefreshCw } from 'lucide-react';
import { apiGet, apiPost, apiPut } from '@/utils/fetchInterceptor';
import { getBasePath } from '@/utils/runtime';
import { Address } from '../pages/ConnectionsPage';
import ServerCard from './ServerCard';
import type { AccessLevel, OpsData, OpsRequest, OpsServer } from './types';

const REFRESH_MS = 10_000;
const ADD_COMMAND = 'bash deploy/alazab/ops/add-server.sh oci1 USER@HOST';

const Code: React.FC<{ text: string }> = ({ text }) => (
  <pre
    className="mt-2 max-h-96 overflow-auto whitespace-pre-wrap break-all rounded border border-[var(--hub-line)] p-3 text-left text-xs"
    dir="ltr"
  >
    {text}
  </pre>
);

const OpsPage: React.FC = () => {
  const { t, i18n } = useTranslation();
  const [data, setData] = useState<OpsData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const root = useMemo(() => `${window.location.origin}${getBasePath().replace(/\/$/, '')}`, []);

  const load = useCallback(async () => {
    const result = await apiGet('/alazab-ops');
    if (result?.success) setData(result.data);
    else setError(result?.message || t('alazab.ops.requestFailed'));
  }, [t]);

  useEffect(() => {
    void load();
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') void load();
    }, REFRESH_MS);
    return () => window.clearInterval(timer);
  }, [load]);

  const run = async (action: Promise<{ success?: boolean; message?: string }>) => {
    setBusy(true);
    const result = await action;
    setBusy(false);
    setError(result?.success ? null : result?.message || t('alazab.ops.requestFailed'));
    await load();
  };

  const nameOf = ({ op, args }: OpsRequest): string =>
    op === 'command'
      ? t('alazab.ops.command')
      : op === 'task'
        ? t('alazab.ops.task', { name: args.task })
        : `${t(`alazab.ops.actions.${args.action}`)} ${args.service}`;
  const decide = (request: OpsRequest, approve: boolean) => {
    const question = t('alazab.ops.confirm', { change: nameOf(request), server: request.server });
    if (!approve || window.confirm(question)) {
      void run(apiPost(`/alazab-ops/requests/${request.id}/decision`, { approve }));
    }
  };
  const setLevel = (server: OpsServer, level: AccessLevel) => {
    if (
      level !== 'operate' ||
      window.confirm(t('alazab.ops.confirmOperate', { server: server.id }))
    ) {
      void run(apiPut(`/alazab-ops/servers/${server.id}/level`, { level }));
    }
  };
  const formatTime = (value: string) =>
    new Date(value).toLocaleString(i18n.language, { dateStyle: 'short', timeStyle: 'medium' });

  const pending = data?.requests.filter((request) => request.status === 'pending') ?? [];
  const recent =
    data?.requests.filter((request) => request.status !== 'pending').slice(0, 10) ?? [];

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="hub-h1">{t('alazab.ops.title')}</h1>
          <p className="hub-sub">{t('alazab.ops.intro')}</p>
        </div>
        <button type="button" className="hub-btn" onClick={() => void load()}>
          <RefreshCw size={14} /> {t('alazab.ops.refresh')}
        </button>
      </header>
      {error && (
        <p role="alert" className="text-sm text-red-600" dir="auto">
          {error}
        </p>
      )}
      {!data && !error && <p className="hub-sub">{t('alazab.ops.loading')}</p>}

      {data && (
        <>
          <section className="space-y-3">
            <h2 className="font-semibold">{t('alazab.ops.waiting')}</h2>
            {pending.length === 0 && (
              <p className="hub-card hub-card-pad hub-sub">{t('alazab.ops.nothingWaiting')}</p>
            )}
            {pending.map((request) => (
              <article key={request.id} className="hub-card hub-card-pad space-y-3">
                <div className="flex flex-wrap items-center gap-2">
                  <strong className="break-all">{nameOf(request)}</strong>
                  <span className="hub-tag" dir="ltr">
                    {request.server}
                  </span>
                  <span className="hub-sub" dir="ltr">
                    {request.id}
                  </span>
                </div>
                {request.op === 'command' && (
                  <>
                    <Code text={request.args.command} />
                    <p className="text-sm text-amber-700 dark:text-amber-400">
                      {t('alazab.ops.commandHint')}
                    </p>
                  </>
                )}
                <p className="break-words text-sm">
                  {t('alazab.ops.reason', { reason: request.reason })}
                </p>
                <p className="hub-sub">{t('alazab.ops.by', { actor: request.actor })}</p>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    className="hub-btn primary"
                    disabled={busy}
                    onClick={() => decide(request, true)}
                  >
                    {t('alazab.ops.approve')}
                  </button>
                  <button
                    type="button"
                    className="hub-btn"
                    disabled={busy}
                    onClick={() => decide(request, false)}
                  >
                    {t('alazab.ops.reject')}
                  </button>
                </div>
              </article>
            ))}
          </section>

          <section className="space-y-3">
            <h2 className="font-semibold">{t('alazab.ops.servers')}</h2>
            {data.servers.length === 0 ? (
              <div className="hub-card hub-card-pad space-y-2 text-sm">
                <p>{t('alazab.ops.noServers')}</p>
                <code className="hub-tag h-auto break-all py-1" dir="ltr">
                  {ADD_COMMAND}
                </code>
              </div>
            ) : (
              <div className="grid items-start gap-3 md:grid-cols-2">
                {data.servers.map((server) => (
                  <ServerCard key={server.id} server={server} busy={busy} onLevel={setLevel} />
                ))}
              </div>
            )}
          </section>

          <section className="hub-card hub-card-pad space-y-3">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0 flex-1">
                <h2 className="font-semibold">{t('alazab.ops.access')}</h2>
                <p className="hub-sub">{t('alazab.ops.accessHint')}</p>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={data.accessEnabled}
                aria-label={t('alazab.ops.access')}
                className={data.accessEnabled ? 'hub-btn primary' : 'hub-btn'}
                disabled={busy}
                onClick={() =>
                  void run(apiPut('/alazab-ops/access', { accessEnabled: !data.accessEnabled }))
                }
              >
                {t(data.accessEnabled ? 'alazab.ops.on' : 'alazab.ops.off')}
              </button>
            </div>
            {data.accessEnabled && <Address url={`${root}/mcp-ops`} />}
          </section>

          <section className="space-y-3">
            <h2 className="font-semibold">{t('alazab.ops.recent')}</h2>
            <div className="hub-card hub-card-pad space-y-3 text-sm">
              {recent.length === 0 && <p className="hub-sub">{t('alazab.ops.noRecent')}</p>}
              {recent.map((request) => (
                <div key={request.id}>
                  <div className="flex flex-wrap items-center gap-2">
                    <strong className="break-all">{nameOf(request)}</strong>
                    <span className="hub-tag" dir="ltr">
                      {request.server}
                    </span>
                    <span className={request.status === 'failed' ? 'text-red-600' : 'hub-sub'}>
                      {t(`alazab.ops.statuses.${request.status}`)}
                    </span>
                    <span className="hub-sub">{formatTime(request.updatedAt)}</span>
                  </div>
                  {request.op === 'command' && (
                    <details className="mt-1">
                      <summary className="cursor-pointer">{t('alazab.ops.details')}</summary>
                      <Code text={request.args.command} />
                      {request.result?.output && <Code text={request.result.output} />}
                    </details>
                  )}
                  {request.error && (
                    <p className="whitespace-pre-wrap break-words text-red-600" dir="auto">
                      {request.error}
                    </p>
                  )}
                </div>
              ))}
            </div>
          </section>

          <section className="space-y-3">
            <h2 className="font-semibold">{t('alazab.ops.log')}</h2>
            <div className="hub-card overflow-x-auto">
              {data.log.length === 0 ? (
                <p className="hub-card-pad hub-sub">{t('alazab.ops.noLog')}</p>
              ) : (
                <table className="w-full min-w-[42rem] text-sm">
                  <thead>
                    <tr>
                      {(['time', 'who', 'server', 'what', 'outcome'] as const).map((column) => (
                        <th key={column} className="p-3 text-start font-semibold">
                          {t(`alazab.ops.${column}`)}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {data.log.map((entry, index) => (
                      <tr
                        key={`${entry.at}-${index}`}
                        style={{ borderTop: '1px solid var(--hub-line)' }}
                      >
                        <td className="whitespace-nowrap p-3">{formatTime(entry.at)}</td>
                        <td className="p-3" dir="auto">
                          {entry.actor}
                        </td>
                        <td className="p-3" dir="ltr">
                          {entry.server}
                        </td>
                        <td className="break-all p-3" dir="auto">
                          {entry.event} {entry.detail === '{}' ? '' : entry.detail}
                        </td>
                        <td className="break-words p-3" dir="auto">
                          {entry.outcome}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          </section>
        </>
      )}
    </div>
  );
};

export default OpsPage;
