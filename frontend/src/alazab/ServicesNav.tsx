import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { NavLink, useLocation } from 'react-router-dom';
import { ChevronDown, FolderKanban, Search } from 'lucide-react';
import { alazabServices } from '@/data/alazabServices';

interface ServicesNavProps {
  compact: boolean;
  onNavigate?: () => void;
}

/** Collapsible, searchable list of ALAZAB service pages in the sidebar. */
const ServicesNav: React.FC<ServicesNavProps> = ({ compact, onNavigate }) => {
  const { t } = useTranslation();
  const [search, setSearch] = useState('');
  const inService = useLocation().pathname.startsWith('/integrations/');
  // The list is long, so it stays closed until it is needed.
  const [expanded, setExpanded] = useState(inService);
  if (compact) return null;

  const query = search.trim().toLowerCase();
  const visible = alazabServices.filter((service) =>
    `${service.label} ${service.id}`.toLowerCase().includes(query),
  );

  return (
    <div>
      <button
        type="button"
        aria-expanded={expanded}
        onClick={() => setExpanded((value) => !value)}
        className="hub-sect flex w-full items-center justify-between px-3 pt-3.5 pb-1.5"
      >
        {t('alazab.nav.services')}
        <ChevronDown
          size={14}
          aria-hidden="true"
          className={expanded ? '' : '-rotate-90 rtl:rotate-90'}
        />
      </button>
      {expanded && (
        <>
          <div className="mx-2 mb-1.5 flex items-center gap-2 rounded-md border border-[var(--hub-line)] px-2">
            <Search size={14} aria-hidden="true" className="shrink-0 text-[var(--hub-ink-3)]" />
            <input
              aria-label={t('alazab.filterServices')}
              placeholder={t('alazab.filterServices')}
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              className="w-full min-w-0 bg-transparent py-1.5 text-xs text-[var(--hub-ink)] outline-none placeholder:text-[var(--hub-ink-3)]"
            />
          </div>
          <nav aria-label={t('alazab.nav.services')} className="flex flex-col gap-0.5 px-2">
            {visible.map((service) => (
              <NavLink
                key={service.id}
                to={`/integrations/${service.id}`}
                onClick={onNavigate}
                className="flex items-center gap-2.5 rounded-md px-2.5 py-1.5 text-[13.5px] text-[var(--hub-ink-2)] transition-colors hover:bg-[var(--hub-surface-hover)] hover:text-[var(--hub-ink)]"
              >
                <FolderKanban className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span className="truncate">{service.label}</span>
              </NavLink>
            ))}
          </nav>
          {visible.length === 0 && (
            <p className="px-4 py-2 text-xs text-[var(--hub-ink-3)]">{t('alazab.noServices')}</p>
          )}
        </>
      )}
    </div>
  );
};

export default ServicesNav;
