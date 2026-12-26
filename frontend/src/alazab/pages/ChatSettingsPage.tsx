import React, { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { ArrowLeft, Plus, Trash2, Save, Settings2 } from 'lucide-react';
import { apiGet } from '@/utils/fetchInterceptor';
import { ChatAgent, ChatPreferences, readChatSettings, writeChatSettings } from '@/chat/chatConfig';

type Providers = { openai: boolean; azure: boolean };
const ChatSettingsPage: React.FC = () => {
  const { t } = useTranslation();
  const [settings, setSettings] = useState<ChatPreferences>(readChatSettings);
  const [providers, setProviders] = useState<Providers | null>(null);
  const [saved, setSaved] = useState(false);
  useEffect(() => {
    void apiGet<{ success: boolean; data?: Providers }>('/alazab-chat/providers')
      .then((result) => { if (result.success && result.data) setProviders(result.data); });
  }, []);
  const update = (id: string, changes: Partial<ChatAgent>) => {
    setSettings((current) => ({
      ...current, agents: current.agents.map((a) => a.id === id ? { ...a, ...changes } : a),
    }));
    setSaved(false);
  };
  const add = () => {
    if (settings.agents.length >= 6) return;
    setSettings((current) => ({
      ...current,
      agents: [...current.agents, {
        id: `agent-${crypto.randomUUID()}`, name: t('alazab.chat.newAgent'), provider: 'openai',
        model: 'gpt-5.1', instruction: 'You are a helpful assistant.', enabled: true,
      }],
    }));
    setSaved(false);
  };
  const save = () => {
    writeChatSettings(settings);
    setSaved(true);
  };
  return <div className="mx-auto max-w-5xl space-y-5">
    <header className="flex flex-wrap items-center justify-between gap-3">
      <div><h1 className="hub-h1">{t('alazab.chat.settings')}</h1><p className="hub-sub">{t('alazab.chat.settingsIntro')}</p></div>
      <Link className="hub-btn" to="/chat"><ArrowLeft size={15} className="rtl:rotate-180" /> {t('alazab.chat.back')}</Link>
    </header>
    <section className="hub-card hub-card-pad space-y-3">
      <div className="flex items-center gap-2 font-semibold"><Settings2 size={17}/> {t('alazab.chat.serverProviders')}</div>
      <p className="hub-sub">{t('alazab.chat.serverProvidersHint')} <code dir="ltr" className="break-words">AZ_CHAT_OPENAI_API_KEY, AZ_CHAT_AZURE_API_KEY, AZ_CHAT_AZURE_ENDPOINT</code></p>
      <div className="flex gap-3 text-sm flex-wrap">
        <span className="hub-tag">OpenAI: {providers?.openai ? t('alazab.chat.configured') : t('alazab.chat.notConfigured')}</span>
        <span className="hub-tag">Azure Foundry: {providers?.azure ? t('alazab.chat.configured') : t('alazab.chat.notConfigured')}</span>
      </div>
    </section>
    <section className="hub-card hub-card-pad space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-semibold">{t('alazab.chat.agents', { count: settings.agents.length })}</h2>
        <button className="hub-btn" type="button" onClick={add} disabled={settings.agents.length >= 6}><Plus size={15}/> {t('alazab.chat.addAgent')}</button>
      </div>
      {settings.agents.map((agent, i) => <div key={agent.id} className="rounded-lg border p-4 space-y-3" style={{borderColor:'var(--hub-line)'}}>
        <div className="flex items-center justify-between gap-3">
          <strong>{t('alazab.chat.agent', { number: i + 1 })}</strong>
          <div className="flex gap-3 items-center">
            <label className="text-sm flex items-center gap-2"><input type="checkbox" checked={agent.enabled} onChange={e=>update(agent.id,{enabled:e.target.checked})}/> {t('alazab.chat.enabled')}</label>
            <button type="button" aria-label={t('alazab.chat.remove', { name: agent.name })} className="hub-icon-btn" onClick={()=>{setSettings(v=>({...v,agents:v.agents.filter(a=>a.id!==agent.id)}));setSaved(false);}}><Trash2 size={15}/></button>
          </div>
        </div>
        <div className="grid gap-3 sm:grid-cols-3">
          <label className="text-sm space-y-1">{t('alazab.chat.name')}<input className="hub-input" maxLength={80} value={agent.name} onChange={e=>update(agent.id,{name:e.target.value})}/></label>
          <label className="text-sm space-y-1">{t('alazab.chat.provider')}<select className="hub-input" value={agent.provider} onChange={e=>update(agent.id,{provider:e.target.value as ChatAgent['provider']})}><option value="openai">OpenAI</option><option value="azure">Azure Foundry</option></select></label>
          <label className="text-sm space-y-1">{t('alazab.chat.model')}<input dir="ltr" className="hub-input" maxLength={100} value={agent.model} onChange={e=>update(agent.id,{model:e.target.value})}/></label>
        </div>
        <label className="block text-sm space-y-1">{t('alazab.chat.instruction')}<textarea dir="auto" rows={3} maxLength={3000} className="hub-input h-auto py-2" value={agent.instruction} onChange={e=>update(agent.id,{instruction:e.target.value})}/></label>
      </div>)}
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="text-sm">{t('alazab.chat.layout')}<select className="hub-input mt-1" value={settings.layout} onChange={e=>{setSettings(s=>({...s,layout:e.target.value as ChatPreferences['layout']}));setSaved(false);}}><option value="columns">{t('alazab.chat.columns')}</option><option value="stack">{t('alazab.chat.stack')}</option></select></label>
        <label className="flex items-center gap-2 text-sm pt-5"><input type="checkbox" checked={settings.includeHistory} onChange={e=>{setSettings(s=>({...s,includeHistory:e.target.checked}));setSaved(false);}}/> {t('alazab.chat.history')}</label>
      </div>
      <div className="flex items-center gap-3"><button type="button" className="hub-btn primary" onClick={save}><Save size={15}/> {t('alazab.chat.save')}</button>{saved && <span className="text-sm text-green-700" role="status">{t('alazab.chat.saved')}</span>}</div>
      <p className="hub-sub">{t('alazab.chat.local')}</p>
    </section>
  </div>;
};
export default ChatSettingsPage;
