import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Activity } from 'lucide-react';
import { apiPost } from '@/utils/fetchInterceptor';
import type { AccessLevel, Health, OpsServer } from './types';

const LEVELS: readonly AccessLevel[] = ['off', 'read', 'approve', 'operate'];
const gb = (mb: number) => (mb / 1024).toFixed(1);

const ServerCard: React.FC<{
  server: OpsServer;
  busy: boolean;
  onLevel: (server: OpsServer, level: AccessLevel) => void;
}> = ({ server, busy, onLevel }) => {
  const { t } = useTranslation();
  const [health, setHealth] = useState<Health | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);

  const check = async () => {
    setChecking(true);
    const result = await apiPost(`/alazab-ops/servers/${server.id}/check`, {});
    setChecking(false);
    setHealth(result?.success ? result.data : null);
    setError(result?.success ? null : result?.message || t('alazab.ops.requestFailed'));
  };

  const warnings = health
    ? [
        ...(health.failedServices.length
          ? [t('alazab.ops.failed', { names: health.failedServices.join(', ') })]
          : []),
        ...(health.rebootRequired ? [t('alazab.ops.reboot')] : []),
      ]
    : [];

  return (
    <article className="hub-card hub-card-pad space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <h3 className="font-semibold" dir="ltr">
            {server.id}
          </h3>
          <span className="hub-sub break-all" dir="ltr">
            {server.host}
          </span>
        </div>
        <button type="button" className="hub-btn" disabled={checking} onClick={() => void check()}>
          <Activity size={14} /> {t(checking ? 'alazab.ops.checking' : 'alazab.ops.check')}
        </button>
      </div>
      <select
        aria-label={t('alazab.ops.level', { server: server.id })}
        className="hub-input w-full"
        value={server.level}
        disabled={busy}
        onChange={(event) => onLevel(server, event.target.value as AccessLevel)}
      >
        {LEVELS.map((level) => (
          <option key={level} value={level}>
            {t(`alazab.ops.levels.${level}`)}
          </option>
        ))}
      </select>
      {error && (
        <p role="alert" className="break-words text-sm text-red-600" dir="auto">
          {error}
        </p>
      )}
      {health && (
        <ul className="space-y-1 text-sm">
          <li dir="auto">
            {health.hostname} · {health.os}
          </li>
          <li>{t('alazab.ops.uptime', { days: health.uptimeDays })}</li>
          <li>
            {t('alazab.ops.memory', {
              free: gb(health.memory.availableMb),
              total: gb(health.memory.totalMb),
            })}
          </li>
          {health.disks.map((disk) => (
            <li key={disk.mount} className={disk.usedPercent >= 85 ? 'text-red-600' : undefined}>
              {t('alazab.ops.disk', {
                mount: `\u2066${disk.mount}\u2069`,
                used: disk.usedPercent,
                free: disk.freeGb,
              })}
            </li>
          ))}
          {warnings.map((warning) => (
            <li key={warning} className="break-words text-red-600">
              {warning}
            </li>
          ))}
          <li className="break-words">
            {health.allowedToChange.length
              ? t('alazab.ops.mayChange', { names: health.allowedToChange.join(', ') })
              : t('alazab.ops.mayChangeNothing')}
          </li>
          <li>{t(health.commands ? 'alazab.ops.commandsOn' : 'alazab.ops.commandsOff')}</li>
        </ul>
      )}
    </article>
  );
};

export default ServerCard;
