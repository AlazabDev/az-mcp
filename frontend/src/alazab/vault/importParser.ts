import type { VaultEntry } from './types';

export type ImportIssue =
  | 'name'
  | 'value'
  | 'excel'
  | 'hosts'
  | 'access'
  | 'placement'
  | 'headerName'
  | 'useInServers'
  | 'expires'
  | 'duplicate'
  | 'reserved';

export interface ImportRow {
  /** Line shown to the user, counted as a spreadsheet does. */
  line: number;
  name: string;
  value: string;
  description: string;
  allowedHosts: string[];
  placement: VaultEntry['placement'];
  access: 'read' | 'write';
  allowInServers: boolean;
  expiresAt?: string;
  issues: ImportIssue[];
  /** The name is already in the vault, so saving replaces it. */
  exists: boolean;
}

export const MAX_IMPORT_BYTES = 512 * 1024;
export const COLUMNS = [
  'name',
  'value',
  'hosts',
  'description',
  'access',
  'placement',
  'header_name',
  'use_in_servers',
  'expires',
] as const;
type Column = (typeof COLUMNS)[number];

const EXAMPLE_PREFIX = 'EXAMPLE_';
// The hub's own secrets: importing them would put the vault key inside the vault it locks.
const RESERVED = new Set(['MCPHUB_CREDENTIAL_ENCRYPTION_KEY', 'JWT_SECRET', 'ADMIN_PASSWORD']);

/** CSV with a byte order mark, so spreadsheets read Arabic text correctly. */
export const buildTemplate = (): string =>
  `\uFEFF${[
    COLUMNS.join(','),
    'EXAMPLE_GITHUB_TOKEN,put-the-value-here,api.github.com,GitHub repositories,read,bearer,,no,2027-06-30',
    'EXAMPLE_SERVICE_KEY,put-the-value-here,api.example.com files.example.com,Two hosts and a custom header,write,header,X-Api-Key,no,',
    'EXAMPLE_DB_PASSWORD,put-the-value-here,,Used only by a server on this hub,read,bearer,,yes,',
  ].join('\r\n')}\r\n`;

export const parseCsv = (text: string): string[][] => {
  const source = text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  const firstLine = source.split('\n', 1)[0];
  const count = (char: string) => firstLine.split(char).length;
  // Excel saves CSV with semicolons in some regions.
  const delimiter = [',', ';', '\t'].reduce((best, char) =>
    count(char) > count(best) ? char : best,
  );
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < source.length; i += 1) {
    const char = source[i];
    if (quoted) {
      if (char !== '"') cell += char;
      else if (source[i + 1] === '"') {
        cell += '"';
        i += 1;
      } else quoted = false;
    } else if (char === '"' && cell === '') quoted = true;
    else if (char === delimiter || char === '\n') {
      row.push(cell);
      cell = '';
      if (char === '\n') {
        rows.push(row);
        row = [];
      }
    } else cell += char;
  }
  if (cell || row.length) rows.push([...row, cell]);
  return rows;
};

const pick = <T>(value: string, choices: Record<string, T>, fallback: T): T | undefined =>
  value === '' ? fallback : choices[value.toLowerCase()];

const toHost = (item: string): string => {
  try {
    return new URL(item.includes('://') ? item : `https://${item}`).host;
  } catch {
    return '';
  }
};

const toDate = (value: string): string | undefined => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return undefined;
  const date = new Date(`${value}T23:59:59Z`);
  return Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value
    ? undefined
    : date.toISOString();
};

/** Returns null when the file does not have the template's required columns. */
export const parseImport = (text: string, existingNames: readonly string[]): ImportRow[] | null => {
  const [header = [], ...body] = parseCsv(text);
  const titles = header.map((title) => title.trim().toLowerCase());
  if (!(['name', 'value', 'hosts'] as const).every((column) => titles.includes(column)))
    return null;
  const existing = new Set(existingNames);
  const seen = new Set<string>();

  return body.flatMap((cells, index): ImportRow[] => {
    const get = (column: Column) => cells[titles.indexOf(column)]?.trim() ?? '';
    if (cells.every((cell) => !cell.trim())) return [];
    const name = get('name').toUpperCase();
    if (name.startsWith(EXAMPLE_PREFIX)) return [];

    const issues: ImportIssue[] = [];
    const check = (valid: boolean, issue: ImportIssue) => {
      if (!valid) issues.push(issue);
    };
    check(/^[A-Z][A-Z0-9_]{1,62}$/.test(name), 'name');
    check(!RESERVED.has(name), 'reserved');
    check(!seen.has(name), 'duplicate');
    seen.add(name);

    const value = get('value');
    // Excel rewrites long numbers such as 1.23457E+17, which destroys the value.
    const damaged = /^\d([.,]\d+)?E\+\d+$/i.test(value);
    check(!damaged, 'excel');
    check(value.length >= 8 && value !== 'put-the-value-here', 'value');

    const allowInServers = pick(
      get('use_in_servers'),
      { yes: true, true: true, نعم: true, no: false, false: false, لا: false },
      false,
    );
    check(allowInServers !== undefined, 'useInServers');
    const hostItems = get('hosts')
      .split(/[\s|;,]+/)
      .filter(Boolean);
    const allowedHosts = hostItems.map(toHost).filter(Boolean);
    check(
      allowedHosts.length === hostItems.length &&
        (allowedHosts.length > 0 || allowInServers === true),
      'hosts',
    );
    const access = pick(
      get('access'),
      { read: 'read', قراءة: 'read', write: 'write', كتابة: 'write' } as const,
      'read',
    );
    check(access !== undefined, 'access');
    const type = pick(
      get('placement'),
      { bearer: 'bearer', basic: 'basic', header: 'header' } as const,
      'bearer',
    );
    check(type !== undefined, 'placement');
    const headerName = get('header_name');
    check(type !== 'header' || /^[A-Za-z0-9-]{1,64}$/.test(headerName), 'headerName');
    const expiresAt = toDate(get('expires'));
    check(get('expires') === '' || expiresAt !== undefined, 'expires');

    return [
      {
        line: index + 2,
        name,
        value,
        description: get('description').slice(0, 300),
        allowedHosts,
        placement: type === 'header' ? { type, headerName } : { type: type ?? 'bearer' },
        access: access ?? 'read',
        allowInServers: allowInServers ?? false,
        expiresAt,
        issues,
        exists: existing.has(name),
      },
    ];
  });
};
