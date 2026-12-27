import { lazy } from 'react';
import { Bot, ClipboardList, KeyRound, MessagesSquare, Server } from 'lucide-react';
import { registerFrontendExtension } from '../extensions/registry';
import { opsAr, opsEn } from './ops/locales';
import { pagesAr, pagesEn } from './pages/locales';
import { vaultAr, vaultEn } from './vault/locales';

const isAdmin = (user: { isAdmin?: boolean } | null | undefined): boolean => Boolean(user?.isAdmin);

// ALAZAB pages plug into MCPHub through its official extension registry, so
// the core router and sidebar stay untouched and upstream upgrades merge cleanly.
registerFrontendExtension({
  id: 'alazab',
  routes: [
    {
      path: '/work',
      component: lazy(() => import('./work/WorkPage')),
      canAccess: isAdmin,
    },
    {
      path: '/ops',
      component: lazy(() => import('./ops/OpsPage')),
      canAccess: isAdmin,
    },
    { path: '/chat', component: lazy(() => import('./pages/ChatPage')) },
    { path: '/chat/settings', component: lazy(() => import('./pages/ChatSettingsPage')) },
    { path: '/connections/chatgpt', component: lazy(() => import('./pages/ConnectionsPage')) },
    {
      path: '/vault',
      component: lazy(() => import('./vault/VaultPage')),
      canAccess: isAdmin,
    },
    { path: '/integrations/:serviceId', component: lazy(() => import('./pages/ServicePage')) },
  ],
  navItems: [
    {
      id: 'alazab-work',
      path: '/work',
      labelKey: 'alazab.work.title',
      section: 'workspace',
      after: 'dashboard',
      icon: ClipboardList,
      canAccess: isAdmin,
    },
    {
      id: 'alazab-ops',
      path: '/ops',
      labelKey: 'alazab.ops.title',
      section: 'workspace',
      after: 'dashboard',
      icon: Server,
      canAccess: isAdmin,
    },
    {
      id: 'alazab-chat',
      path: '/chat',
      labelKey: 'alazab.nav.chat',
      section: 'workspace',
      order: 1,
      icon: MessagesSquare,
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
          connections: 'AI Connections',
          services: 'Alazab Services',
        },
        filterServices: 'Find service...',
        noServices: 'No matching services',
        vault: vaultEn,
        ops: opsEn,
        ...pagesEn,
      },
    },
    ar: {
      alazab: {
        nav: {
          chat: 'محادثة الوكلاء',
          connections: 'ربط الوكلاء',
          services: 'خدمات العزب',
        },
        filterServices: 'ابحث عن خدمة...',
        noServices: 'لا توجد خدمات مطابقة',
        vault: vaultAr,
        ops: opsAr,
        ...pagesAr,
      },
    },
  },
});
