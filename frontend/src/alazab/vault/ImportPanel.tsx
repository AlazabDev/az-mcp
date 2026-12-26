import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Download, Upload } from 'lucide-react';
import { apiPut } from '@/utils/fetchInterceptor';
import { MAX_IMPORT_BYTES, buildTemplate, parseImport, type ImportRow } from './importParser';

interface ImportPanelProps {
  existingNames: string[];
  onClose: () => void;
  onChanged: () => void;
}

type ReviewRow = ImportRow & { selected: boolean; error?: string };

const downloadTemplate = () => {
  const url = URL.createObjectURL(new Blob([buildTemplate()], { type: 'text/csv;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = 'alazab-secrets-template.csv';
  link.click();
  URL.revokeObjectURL(url);
};

/** Reads the filled template in the browser; only the ticked rows are sent to the hub. */
const ImportPanel: React.FC<ImportPanelProps> = ({ existingNames, onClose, onChanged }) => {
  const { t } = useTranslation();
  const [rows, setRows] = useState<ReviewRow[]>([]);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [saved, setSaved] = useState(0);

  const readFile = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    setSaved(0);
    setRows([]);
    if (file.size > MAX_IMPORT_BYTES) {
      setMessage(t('alazab.vault.importTooLarge'));
      return;
    }
    const parsed = parseImport(await file.text(), existingNames);
    setRows(
      (parsed ?? []).map((row) => ({ ...row, selected: row.issues.length === 0 && !row.exists })),
    );
    setMessage(
      parsed === null
        ? t('alazab.vault.importWrongColumns')
        : parsed.length === 0
          ? t('alazab.vault.importNothing')
          : null,
    );
  };

  const selected = rows.filter((row) => row.selected);

  const save = async () => {
    setBusy(true);
    const errors = new Map<number, string>();
    for (const row of selected) {
      const result = await apiPut(`/alazab-vault/secrets/${encodeURIComponent(row.name)}`, {
        value: row.value,
        description: row.description,
        allowedHosts: row.allowedHosts,
        placement: row.placement,
        access: row.access,
        allowInServers: row.allowInServers,
        expiresAt: row.expiresAt,
        enabled: true,
      });
      if (!result?.success) {
        errors.set(row.line, result?.message || t('alazab.vault.saveFailed'));
      }
    }
    // Drop saved values from memory; keep only the rows that still need attention.
    setRows((current) =>
      current
        .filter((row) => !row.selected || errors.has(row.line))
        .map((row) => ({ ...row, error: errors.get(row.line) })),
    );
    setSaved(selected.length - errors.size);
    setBusy(false);
    onChanged();
  };

  return (
    <section className="hub-card hub-card-pad space-y-4" data-testid="vault-import">
      <div>
        <h2 className="font-semibold">{t('alazab.vault.importTitle')}</h2>
        <ol className="hub-sub list-decimal space-y-1 ps-5 pt-2">
          <li>{t('alazab.vault.importStep1')}</li>
          <li>{t('alazab.vault.importStep2')}</li>
          <li>{t('alazab.vault.importStep3')}</li>
        </ol>
      </div>
      <div className="flex flex-wrap gap-2">
        <button type="button" className="hub-btn" onClick={downloadTemplate}>
          <Download size={14} /> {t('alazab.vault.importTemplate')}
        </button>
        <label className="hub-btn primary cursor-pointer focus-within:outline focus-within:outline-2">
          <Upload size={14} /> {t('alazab.vault.importChoose')}
          <input
            type="file"
            accept=".csv,text/csv"
            className="sr-only"
            disabled={busy}
            onChange={(event) => void readFile(event)}
          />
        </label>
        <button type="button" className="hub-btn ms-auto" disabled={busy} onClick={onClose}>
          {t('alazab.vault.close')}
        </button>
      </div>
      {message && (
        <p role="alert" className="text-sm text-red-600">
          {message}
        </p>
      )}
      {saved > 0 && (
        <p role="status" className="text-sm font-medium">
          {t('alazab.vault.importSaved', { count: saved })} {t('alazab.vault.importCleanup')}
        </p>
      )}

      {rows.length > 0 && (
        <>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[720px] text-sm">
              <thead>
                <tr className="hub-sub">
                  <th className="p-2" />
                  {(['importLine', 'name', 'value', 'hosts', 'access', 'importNote'] as const).map(
                    (key) => (
                      <th key={key} className="p-2 text-start font-medium">
                        {t(`alazab.vault.${key}`)}
                      </th>
                    ),
                  )}
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={row.line} className="border-t border-[var(--hub-line)] align-top">
                    <td className="p-2">
                      <input
                        type="checkbox"
                        aria-label={row.name || String(row.line)}
                        disabled={busy || row.issues.length > 0}
                        checked={row.selected}
                        onChange={(event) => {
                          const { checked } = event.target;
                          setRows((current) =>
                            current.map((item) =>
                              item.line === row.line ? { ...item, selected: checked } : item,
                            ),
                          );
                        }}
                      />
                    </td>
                    <td className="p-2">{row.line}</td>
                    <td className="p-2">
                      <code className="break-all font-semibold">{row.name}</code>
                      <div className="hub-sub" dir="auto">
                        {row.description}
                      </div>
                    </td>
                    <td className="p-2 whitespace-nowrap">
                      <bdi dir="ltr">{row.value ? `•••••• (${row.value.length})` : '-'}</bdi>
                    </td>
                    <td className="p-2">
                      {row.allowedHosts.length > 0 ? (
                        <bdi dir="ltr" className="break-all">
                          {row.allowedHosts.join(', ')}
                        </bdi>
                      ) : (
                        row.allowInServers && t('alazab.vault.localOnly')
                      )}
                    </td>
                    <td className="p-2">{t(`alazab.vault.${row.access}`)}</td>
                    <td className="p-2">
                      {row.issues.map((issue) => (
                        <div key={issue} className="text-red-600">
                          {t(`alazab.vault.issue_${issue}`)}
                        </div>
                      ))}
                      {row.error && <div className="text-red-600">{row.error}</div>}
                      {row.exists && row.issues.length === 0 && t('alazab.vault.importExists')}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <button
            type="button"
            className="hub-btn primary"
            disabled={busy || selected.length === 0}
            onClick={() => void save()}
          >
            {busy
              ? t('alazab.vault.importSaving')
              : t('alazab.vault.importSave', { count: selected.length })}
          </button>
        </>
      )}
    </section>
  );
};

export default ImportPanel;
