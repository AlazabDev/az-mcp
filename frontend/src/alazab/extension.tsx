import { lazy } from 'react';
import { Bot, KeyRound, MessagesSquare, Settings2 } from 'lucide-react';
import { registerFrontendExtension } from '../extensions/registry';
import { vaultAr, vaultEn } from './vault/locales';

const isAdmin = (user: { isAdmin?: boolean } | null | undefined): boolean => Boolean(user?.isAdmin);

// ALAZAB pages plug into MCPHub through its official extension registry, so
// the core router and sidebar stay untouched and upstream upgrades merge cleanly.
registerFrontendExtension({
  id: 'alazab',
  routes: [
    { path: '/chat', component: lazy(() => import('../pages/AlazabChatPage')) },
    { path: '/chat/settings', component: lazy(() => import('../pages/AlazabChatSettingsPage')) },
    { path: '/connections/chatgpt', component: lazy(() => import('../pages/AIConnectionsPage')) },
    {
      path: '/vault',
      component: lazy(() => import('./vault/VaultPage')),
      canAccess: isAdmin,
    },
    { path: '/integrations/:serviceId', component: lazy(() => import('../pages/AlazabServicePage')) },
  ],
  navItems: [
    {
      id: 'alazab-chat',
      path: '/chat',
      labelKey: 'alazab.nav.chat',
      section: 'workspace',
      order: 1,
      icon: MessagesSquare,
      end: true,
    },
    {
      id: 'alazab-chat-settings',
      path: '/chat/settings',
      labelKey: 'alazab.nav.chatSettings',
      section: 'workspace',
      order: 2,
      icon: Settings2,
    },
    {
      id: 'alazab-connections',
      path: '/connections/chatgpt',
      labelKey: 'alazab.nav.connections',
      section: 'workspace',
      order: 3,
      icon: Bot,
    },
    {
      id: 'alazab-vault',
      path: '/vault',
      labelKey: 'alazab.vault.title',
      section: 'workspace',
      order: 4,
      icon: KeyRound,
      canAccess: isAdmin,
    },
  ],
  locales: {
    en: {
      alazab: {
        nav: {
          chat: 'Multi-Agent Chat',
          chatSettings: 'Chat Settings',
          connections: 'AI Connections',
          services: 'Alazab Services',
        },
        filterServices: 'Find service...',
        noServices: 'No matching services',
        vault: vaultEn,
      },
    },
    ar: {
      alazab: {
        nav: {
          chat: 'محادثة الوكلاء',
          chatSettings: 'إعدادات المحادثة',
          connections: 'ربط تطبيقات الذكاء الاصطناعي',
          services: 'خدمات العزب',
        },
        filterServices: 'ابحث عن خدمة...',
        noServices: 'لا توجد خدمات مطابقة',
        vault: vaultAr,
      },
    },
  },
});
