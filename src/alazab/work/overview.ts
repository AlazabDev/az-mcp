import { getAllGroups } from '../../services/groupService.js';
import { getServersInfo } from '../../services/mcpService.js';
import { getVault } from '../vault/store.js';
import { listWorkItems, type WorkItem } from './store.js';

const summarize = ({ id, title, project, status, updatedAt, messages }: WorkItem) => {
  const last = messages[messages.length - 1];
  return {
  id,
  title,
  project: project || null,
  status,
  updatedAt,
  lastMessage: last ? { by: last.by, text: last.text.slice(0, 300) } : null,
  };
};

export const getServerStates = async () =>
  (await getServersInfo()).map((server) => ({
    name: server.name,
    enabled: server.enabled !== false,
    status: server.status,
    tools: server.tools?.length ?? 0,
    ...(server.error ? { error: String(server.error).slice(0, 200) } : {}),
  }));

/** Everything an AI client needs at the start of a session, in one call. */
export const getOverview = async (baseUrl: string) => {
  const [servers, groups, vault, items] = await Promise.all([
    getServerStates(),
    getAllGroups(),
    getVault(),
    listWorkItems(),
  ]);
  return {
    waitingForAssistant: items.filter((item) => item.status === 'waiting_assistant').map(summarize),
    waitingForUser: items.filter((item) => item.status === 'waiting_user').map(summarize),
    recentlyDone: items
      .filter((item) => item.status === 'done')
      .slice(0, 5)
      .map(summarize),
    servers,
    groups: groups.map((group) => ({
      name: group.name,
      description: group.description ?? '',
      endpoint: `${baseUrl}/mcp/${encodeURIComponent(group.name)}`,
      servers: (group.servers ?? []).map((entry) => (typeof entry === 'string' ? entry : entry.name)),
    })),
    secrets: vault.entries.map(({ name, status, enabled }) => ({ name, status, enabled })),
  };
};
