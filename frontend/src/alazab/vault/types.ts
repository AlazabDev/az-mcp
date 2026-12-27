export type TestOutcome = 'valid' | 'limited' | 'rejected' | 'unclear' | 'unsupported';
export interface SecretTest {
  at: string;
  outcome: TestOutcome;
  service?: string;
  detail?: string;
}

export interface VaultEntry {
  name: string;
  description: string;
  allowedHosts: string[];
  placement: { type: 'bearer' | 'basic' | 'header'; headerName?: string; prefix?: string };
  access: 'read' | 'write';
  allowInServers: boolean;
  status: 'requested' | 'ready';
  enabled: boolean;
  hasValue: boolean;
  expiresAt?: string;
  requestedBy?: string;
  lastUsedAt?: string;
  lastTest?: SecretTest;
}

export interface VaultData {
  entries: VaultEntry[];
  usage: {
    at: string;
    secret: string;
    actor: string;
    method: string;
    host: string;
    path: string;
    outcome: string;
  }[];
}
