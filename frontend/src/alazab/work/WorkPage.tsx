import React, { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { CheckCircle2, Circle, KeyRound, Plus, RefreshCw, ServerCrash } from 'lucide-react';
import { apiDelete, apiGet, apiPost } from '@/utils/fetchInterceptor';
import WorkItemCard from './WorkItemCard';
import type { WorkData, WorkStatus } from './types';

const REFRESH_MS = 30_000;

const WorkPage: React.FC = () => {
  const { t } = useTranslation();
  const [data, setData] = useState<WorkData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [draft, setDraft] = useState({ title: '', project: '', details: '' });
  const [showDone, setShowDone] = useState(false);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const result = await apiGet('/alazab-work');
    if (result?.success) {
      setData(result.data);
      setError(null);
    } else setError(result?.message || t('alazab.work.loadFailed'));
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
    if (result?.success) {
      await load();
      return true;
    }
    setError(result?.message || t('alazab.work.saveFailed'));
    return false;
  };

  const create = async (event: React.FormEvent) => {
    event.preventDefault();
    if (await run(apiPost('/alazab-work/items', draft))) {
      setDraft({ title: '', project: '', details: '' });
      setCreating(false);
    }
  };
  const reply = (id: string, text: string, status?: WorkStatus) =>
    run(apiPost(`/alazab-work/items/${id}/replies`, { text, status }));
  const remove = (id: string, title: string) => {
    if (window.confirm(t('alazab.work.confirmRemove', { title }))) {
      void run(apiDelete(`/alazab-work/items/${id}`));
    }
  };

  const byStatus = (status: WorkStatus) => data?.items.filter((item) => item.status === status) ?? [];
  const mine = byStatus('waiting_user');
  const assistant = byStatus('waiting_assistant');
  const done = byStatus('done');
  const offline =
    data?.servers.filter((server) => server.enabled && !['connected', 'connecting'].includes(server.status)) ??
    [];
  const attention = mine.length + (data?.pendingSecrets.length ?? 0) + offline.length;

  const steps = data
    ? [
        { key: 'stepServer', done: data.servers.length > 0, to: '/servers' },
        { key: 'stepAccess', done: data.accessEnabled, to: '/connections/chatgpt' },
      ]
    : [];
  const list = (items: typeof mine) =>
    items.map((item) => (
      <WorkItemCard key={item.id} item={item} busy={busy} onReply={reply} onRemove={remove} />
    ));

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="hub-h1">{t('alazab.work.title')}</h1>
          <p className="hub-sub">
            {data
              ? attention > 0
                ? t('alazab.work.attention', { count: attention })
                : t('alazab.work.allClear')
              : t('alazab.work.loading')}
          </p>
        </div>
        <div className="flex gap-2">
          <button type="button" className="hub-btn" onClick={() => void load()}>
            <RefreshCw size={14} /> {t('alazab.work.refresh')}
          </button>
          <button type="button" className="hub-btn primary" onClick={() => setCreating(true)}>
            <Plus size={14} /> {t('alazab.work.new')}
          </button>
        </div>
      </header>

      {error && (
        <p role="alert" className="text-sm text-red-600">
          {error}
        </p>
      )}

      {steps.some((step) => !step.done) && (
        <section className="hub-card hub-card-pad space-y-2">
          <h2 className="font-semibold">{t('alazab.work.setup')}</h2>
          {steps.map((step) => (
            <Link key={step.key} to={step.to} className="flex items-center gap-2 text-sm hover:underline">
              {step.done ? (
                <CheckCircle2 size={16} className="shrink-0 text-green-600" />
              ) : (
                <Circle size={16} className="shrink-0" />
              )}
              {t(`alazab.work.${step.key}`)}
            </Link>
          ))}
        </section>
      )}

      {creating && (
        <form onSubmit={create} className="hub-card hub-card-pad space-y-3">
          <div className="grid gap-3 sm:grid-cols-3">
            <label className="space-y-1.5 text-sm sm:col-span-2">
              <span>{t('alazab.work.itemTitle')}</span>
              <input
                autoFocus
                required
                maxLength={200}
                className="hub-input w-full"
                value={draft.title}
                onChange={(event) => setDraft({ ...draft, title: event.target.value })}
              />
            </label>
            <label className="space-y-1.5 text-sm">
              <span>{t('alazab.work.project')}</span>
              <input
                maxLength={80}
                list="alazab-projects"
                className="hub-input w-full"
                value={draft.project}
                onChange={(event) => setDraft({ ...draft, project: event.target.value })}
              />
              <datalist id="alazab-projects">
                {[...new Set(data?.items.map((item) => item.project).filter(Boolean))].map((name) => (
                  <option key={name} value={name} />
                ))}
              </datalist>
            </label>
          </div>
          <label className="block space-y-1.5 text-sm">
            <span>{t('alazab.work.details')}</span>
            <textarea
              rows={4}
              maxLength={8000}
              className="hub-input h-auto w-full py-2"
              value={draft.details}
              onChange={(event) => setDraft({ ...draft, details: event.target.value })}
            />
          </label>
          <p className="hub-sub">{t('alazab.work.noSecrets')}</p>
          <div className="flex gap-2">
            <button type="submit" className="hub-btn primary" disabled={busy}>
              {t('alazab.work.send')}
            </button>
            <button type="button" className="hub-btn" onClick={() => setCreating(false)}>
              {t('alazab.work.cancel')}
            </button>
          </div>
        </form>
      )}

      {data && (
        <>
          <section className="space-y-3">
            <h2 className="font-semibold">{t('alazab.work.waitingUser')}</h2>
            {data.pendingSecrets.map((secret) => (
              <Link
                key={secret.name}
                to="/vault"
                className="hub-card hub-card-pad flex items-center gap-3 text-sm"
              >
                <KeyRound size={18} className="shrink-0" />
                <span className="min-w-0 flex-1">
                  <strong className="block">{t('alazab.work.secretNeeded', { name: secret.name })}</strong>
                  <span className="hub-sub">{secret.description}</span>
                </span>
              </Link>
            ))}
            {offline.map((server) => (
              <Link
                key={server.name}
                to="/servers"
                className="hub-card hub-card-pad flex items-center gap-3 text-sm"
              >
                <ServerCrash size={18} className="shrink-0 text-red-600" />
                <span className="min-w-0 flex-1">
                  <strong className="block">{t('alazab.work.serverDown', { name: server.name })}</strong>
                  {server.error && (
                    <span className="hub-sub block break-words" dir="auto">
                      {server.error}
                    </span>
                  )}
                </span>
              </Link>
            ))}
            {list(mine)}
            {attention === 0 && (
              <p className="hub-card hub-card-pad hub-sub">{t('alazab.work.nothingForYou')}</p>
            )}
          </section>

          <section className="space-y-3">
            <h2 className="font-semibold">{t('alazab.work.waitingAssistant')}</h2>
            {assistant.length ? (
              list(assistant)
            ) : (
              <p className="hub-card hub-card-pad hub-sub">{t('alazab.work.nothingForAssistant')}</p>
            )}
          </section>

          {done.length > 0 && (
            <section className="space-y-3">
              <button
                type="button"
                className="hub-btn"
                aria-expanded={showDone}
                onClick={() => setShowDone(!showDone)}
              >
                {t('alazab.work.done')} ({done.length})
              </button>
              {showDone && list(done)}
            </section>
          )}
        </>
      )}
    </div>
  );
};

export default WorkPage;
