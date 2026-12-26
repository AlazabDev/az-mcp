export type WorkStatus = 'waiting_user' | 'waiting_assistant' | 'done';

export interface WorkItem {
  id: string;
  title: string;
  project: string;
  status: WorkStatus;
  options: string[];
  messages: { at: string; by: 'user' | 'assistant'; actor: string; text: string }[];
  updatedAt: string;
}

export interface WorkData {
  accessEnabled: boolean;
  items: WorkItem[];
  servers: { name: string; enabled: boolean; status: string; tools: number; error?: string }[];
  pendingSecrets: { name: string; description: string }[];
}
