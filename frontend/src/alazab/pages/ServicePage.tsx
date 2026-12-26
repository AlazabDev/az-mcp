import React, { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useParams } from 'react-router-dom';
import { FolderOpen, RefreshCw, Search, Server as ServerIcon } from 'lucide-react';
import { alazabServices } from '@/data/alazabServices';
import { useServerData } from '@/hooks/useServerData';
import { useGroupData } from '@/hooks/useGroupData';
import { Server } from '@/types';
import ServerCard from '@/components/ServerCard';
import AddServerForm from '@/components/AddServerForm';
import EditServerForm from '@/components/EditServerForm';

// Exact token matching avoids classifying a service as connected merely because
// its name happens to occur inside another server's descriptive text.
const tokens = (value: string) => value.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
const matchesService = (server: Server, serviceId: string): boolean => {
  const serverTokens = tokens(server.name);
  const target = serviceId.toLowerCase();
  return server.name.toLowerCase() === target ||
    serverTokens.includes(target) ||
    (target === 'mcphub' && serverTokens.includes('mcp') && serverTokens.includes('hub')) ||
    (target === 'mcp-app' && serverTokens.includes('mcp') && serverTokens.includes('app'));
};

const ServicePage: React.FC = () => {
  const { t } = useTranslation();
  const { serviceId } = useParams<{ serviceId: string }>();
  const service = alazabServices.find((item) => item.id === serviceId);
  const {
    allServers, isLoading, error, handleServerAdd, handleServerEdit,
    handleServerRemove, handleServerToggle, handleServerVisibilityChange,
    handleServerReload, handleServerReinstall, handleServerOAuthDisconnect, triggerRefresh,
  } = useServerData({ refreshOnMount: true });

  const [search, setSearch] = useState('');
  // Persist associations in MCPHub groups, not browser localStorage.
  const { groups, createGroup, updateGroupServers, triggerRefresh: refreshGroups } = useGroupData();
  const groupName = serviceId ? `alazab-${serviceId}` : '';
  const serviceGroup = groups.find((group) => group.name === groupName);
  const managedNames = (serviceGroup?.servers ?? []).map((entry) =>
    typeof entry === 'string' ? entry : entry.name
  );
  const [mappingBusy, setMappingBusy] = useState(false);
  const [mappingError, setMappingError] = useState<string | null>(null);

  const assignServer = async (name: string) => {
    if (!serviceId || !name || mappingBusy || managedNames.includes(name)) return;
    setMappingBusy(true);
    setMappingError(null);
    try {
      const updated = serviceGroup
        ? await updateGroupServers(serviceGroup.id, [...managedNames, name])
        : await createGroup(groupName, `Alazab service: ${serviceId}`, [name]);
      if (!updated || (!serviceGroup && 'success' in updated && !updated.success)) {
        setMappingError(t('alazab.service.attachFailed'));
      }
      refreshGroups();
    } catch (error) {
      setMappingError(error instanceof Error ? error.message : String(error));
    } finally {
      setMappingBusy(false);
    }
  };
  const unassignServer = async (name: string) => {
    if (!serviceGroup || mappingBusy) return;
    setMappingBusy(true);
    setMappingError(null);
    try {
      const updated = await updateGroupServers(
        serviceGroup.id,
        managedNames.filter((value) => value !== name),
      );
      if (!updated) setMappingError(t('alazab.service.detachFailed'));
      refreshGroups();
    } catch (error) {
      setMappingError(error instanceof Error ? error.message : String(error));
    } finally {
      setMappingBusy(false);
    }
  };
  const [editingServer, setEditingServer] = useState<Server | null>(null);
  const [selectedName, setSelectedName] = useState<string | null>(null);
  const [loadingEdit, setLoadingEdit] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  const matchingServers = useMemo(() => {
    if (!service) return [];
    return allServers.filter((server) => managedNames.includes(server.name) || matchesService(server, service.id))
      .filter((server) => server.name.toLowerCase().includes(search.trim().toLowerCase()));
  }, [allServers, service, search, managedNames]);

  const editServer = async (server: Server) => {
    if (loadingEdit) return;
    setSelectedName(server.name);
    setLoadingEdit(true);
    setActionError(null);
    try {
      const full = await handleServerEdit(server);
      if (full) setEditingServer(full as Server);
      else setActionError(t('alazab.service.editFailed'));
    } catch (e) {
      setActionError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoadingEdit(false);
      setSelectedName(null);
    }
  };

  if (!service) {
    return <div className="hub-card hub-card-pad">
      <h1 className="hub-h1">{t('alazab.service.unknown')}</h1>
      <Link to="/servers" className="hub-btn mt-4">{t('nav.servers')}</Link>
    </div>;
  }

  // Explicit assignments live in MCPHub's persisted groups.
  const connected = matchingServers.filter((server) => server.status === 'connected').length;
  const toolCount = matchingServers.reduce((sum, server) => sum + (server.tools?.length ?? 0), 0);

  return (
    <section className="space-y-5">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <FolderOpen size={24} style={{ color: '#FFB900' }} />
            <h1 className="hub-h1">{service.label}</h1>
          </div>
          <p className="hub-sub">{t(`alazab.serviceInfo.${service.id}`, { defaultValue: service.description })}</p>
        </div>
        <div className="flex items-center gap-2">
          <button type="button" className="hub-btn" onClick={triggerRefresh}>
            <RefreshCw size={14} /> {t('alazab.service.refresh')}
          </button>
          <AddServerForm onAdd={handleServerAdd} />
        </div>
      </header>

      <div className="grid gap-3 sm:grid-cols-3">
        <div className="hub-card hub-card-pad"><div className="hub-sub">{t('alazab.service.registered')}</div><div className="text-2xl font-semibold">{matchingServers.length}</div></div>
        <div className="hub-card hub-card-pad"><div className="hub-sub">{t('alazab.service.connected')}</div><div className="text-2xl font-semibold">{connected}</div></div>
        <div className="hub-card hub-card-pad"><div className="hub-sub">{t('alazab.service.tools')}</div><div className="text-2xl font-semibold">{toolCount}</div></div>
      </div>

      <div className="hub-card hub-card-pad flex flex-wrap items-center gap-3">
        <Search size={16} style={{ color: 'var(--hub-ink-3)' }} />
        <input aria-label={t('alazab.service.search')} className="hub-input max-w-sm" placeholder={t('alazab.service.search')} value={search} onChange={(e) => setSearch(e.target.value)} />
        <select aria-label={t('alazab.service.attach')} className="hub-input max-w-xs" value="" disabled={mappingBusy} onChange={(e) => { void assignServer(e.target.value); }}><option value="">{t('alazab.service.attach')}</option>{allServers.filter((server) => !matchingServers.some((entry) => entry.name === server.name)).map((server) => <option key={server.name} value={server.name}>{server.name}</option>)}</select>
        <Link to="/groups" className="hub-btn">{t('alazab.service.groups')}</Link>
        <Link to="/connections/chatgpt" className="hub-btn">{t('alazab.service.connections')}</Link>
      </div>

      {(error || actionError || mappingError) && <div role="alert" className="hub-card hub-card-pad text-red-600">{mappingError || actionError || error}</div>}

      {isLoading && <p className="hub-sub">{t('alazab.service.loading')}</p>}
      {!isLoading && matchingServers.length === 0 && (
        <div className="hub-card hub-card-pad space-y-3">
          <div className="flex items-center gap-2 font-semibold"><ServerIcon size={18} /> {t('alazab.service.empty')}</div>
          <p className="hub-sub">{t('alazab.service.emptyHint')}</p>
        </div>
      )}

      {matchingServers.map((server) => (
        <div key={server.name} className="space-y-1">
          {managedNames.includes(server.name) && <button type="button" className="hub-btn sm" disabled={mappingBusy} onClick={() => { void unassignServer(server.name); }}>{t('alazab.service.detach')}</button>}
          <ServerCard
            server={server}
            onEdit={() => { void editServer(server); }}
            onRemove={(name) => { void handleServerRemove(name); }}
            onToggle={handleServerToggle}
            onVisibilityChange={handleServerVisibilityChange}
            onRefresh={triggerRefresh}
            onReload={handleServerReload}
            onReinstall={handleServerReinstall}
            onOAuthDisconnect={handleServerOAuthDisconnect}
          />
          {selectedName === server.name && <p className="hub-sub">{t('alazab.service.loadingConfig')}</p>}
        </div>
      ))}

      {editingServer && (
        <EditServerForm
          server={editingServer}
          onCancel={() => setEditingServer(null)}
          onEdit={() => { setEditingServer(null); triggerRefresh(); }}
        />
      )}
    </section>
  );
};

export default ServicePage;
