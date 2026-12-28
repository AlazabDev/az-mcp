export type AccessLevel = 'off' | 'read' | 'approve' | 'operate';
export type RequestStatus = 'pending' | 'running' | 'done' | 'failed' | 'rejected' | 'expired';

export interface OpsServer {
  id: string;
  host: string;
  level: AccessLevel;
}

export interface OpsRequest {
  id: string;
  server: string;
  op: 'action' | 'task' | 'command';
  args: Record<string, string>;
  reason: string;
  actor: string;
  status: RequestStatus;
  updatedAt: string;
  result?: { output?: string };
  error?: string;
}

export interface OpsData {
  accessEnabled: boolean;
  servers: OpsServer[];
  requests: OpsRequest[];
  log: {
    at: string;
    actor: string;
    server: string;
    event: string;
    detail: string;
    outcome: string;
    requestId?: string;
  }[];
}

export interface Health {
  hostname: string;
  os: string;
  uptimeDays: number;
  memory: { totalMb: number; availableMb: number };
  disks: { mount: string; usedPercent: number; freeGb: number }[];
  failedServices: string[];
  rebootRequired: boolean;
  allowedToChange: string[];
  commands?: boolean;
}
