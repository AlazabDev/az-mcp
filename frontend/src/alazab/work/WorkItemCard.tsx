import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Trash2 } from 'lucide-react';
import type { WorkItem, WorkStatus } from './types';

interface WorkItemCardProps {
  item: WorkItem;
  busy: boolean;
  onReply: (id: string, text: string, status?: WorkStatus) => Promise<boolean>;
  onRemove: (id: string, title: string) => void;
}

const WorkItemCard: React.FC<WorkItemCardProps> = ({ item, busy, onReply, onRemove }) => {
  const { t, i18n } = useTranslation();
  const [text, setText] = useState('');
  const [open, setOpen] = useState(item.status === 'waiting_user');
  const formatTime = (value: string) =>
    new Date(value).toLocaleString(i18n.language, { dateStyle: 'medium', timeStyle: 'short' });
  const send = async (value: string, status?: WorkStatus) => {
    if (await onReply(item.id, value, status)) setText('');
  };

  return (
    <article className="hub-card hub-card-pad space-y-3">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className="flex w-full flex-wrap items-center gap-2 text-start"
      >
        <strong className="min-w-0 basis-full break-words sm:flex-1 sm:basis-0">
          {item.title}
        </strong>
        {item.project && (
          <span className="hub-tag" dir="auto">
            {item.project}
          </span>
        )}
        <span className="hub-sub">{formatTime(item.updatedAt)}</span>
      </button>

      {open && (
        <>
          {item.messages.map((message, index) => (
            <div
              key={`${message.at}-${index}`}
              className="border-s-2 ps-3 text-sm"
              style={{ borderColor: message.by === 'user' ? '#ffb900' : 'var(--hub-line)' }}
            >
              <span className="hub-sub">
                <bdi>{t(message.by === 'user' ? 'alazab.work.byUser' : 'alazab.work.byAssistant')}</bdi>
                {' · '}
                <bdi>{formatTime(message.at)}</bdi>
              </span>
              <p className="whitespace-pre-wrap break-words leading-relaxed" dir="auto">
                {message.text}
              </p>
            </div>
          ))}

          {item.status === 'waiting_user' && item.options.length > 0 && (
            <div className="flex flex-wrap gap-2">
              {item.options.map((option) => (
                <button
                  key={option}
                  type="button"
                  className="hub-btn primary h-auto min-h-9 whitespace-normal"
                  disabled={busy}
                  onClick={() => void send(option)}
                >
                  {option}
                </button>
              ))}
            </div>
          )}

          <form
            className="space-y-2"
            onSubmit={(event) => {
              event.preventDefault();
              void send(text);
            }}
          >
            <textarea
              rows={2}
              maxLength={8000}
              dir={text ? 'auto' : undefined}
              aria-label={t('alazab.work.reply')}
              placeholder={t('alazab.work.reply')}
              className="hub-input h-auto w-full py-2"
              value={text}
              onChange={(event) => setText(event.target.value)}
            />
            <div className="flex flex-wrap gap-2">
              <button type="submit" className="hub-btn" disabled={busy || !text.trim()}>
                {t('alazab.work.sendReply')}
              </button>
              {item.status !== 'done' && (
                <button
                  type="button"
                  className="hub-btn"
                  disabled={busy}
                  onClick={() => void send(text, 'done')}
                >
                  {t('alazab.work.markDone')}
                </button>
              )}
              <button
                type="button"
                className="hub-btn ms-auto"
                aria-label={`${t('alazab.work.remove')} ${item.title}`}
                onClick={() => onRemove(item.id, item.title)}
              >
                <Trash2 size={14} />
              </button>
            </div>
          </form>
        </>
      )}
    </article>
  );
};

export default WorkItemCard;
