import {
  COLUMNS,
  buildTemplate,
  parseCsv,
  parseImport,
} from '../../frontend/src/alazab/vault/importParser.js';
import { vaultAr, vaultEn } from '../../frontend/src/alazab/vault/locales.js';

const header = COLUMNS.join(',');
const one = (line: string, existing: string[] = []) =>
  parseImport(`${header}\n${line}`, existing)![0];

describe('vault CSV import', () => {
  it('offers a template whose examples are skipped but valid once filled', () => {
    expect(parseImport(buildTemplate(), [])).toEqual([]);
    const filled = buildTemplate()
      .replace(/EXAMPLE_/g, 'MY_')
      .replace(/put-the-value-here/g, 'real-value-123');
    const rows = parseImport(filled, [])!;
    expect(rows.map((row) => row.issues)).toEqual([[], [], []]);
    expect(rows[0]).toMatchObject({ allowedHosts: ['api.github.com'], access: 'read' });
    expect(rows[0].expiresAt).toBe('2027-06-30T23:59:59.000Z');
    expect(rows[1]).toMatchObject({
      allowedHosts: ['api.example.com', 'files.example.com'],
      access: 'write',
      placement: { type: 'header', headerName: 'X-Api-Key' },
    });
    expect(rows[2]).toMatchObject({ allowedHosts: [], allowInServers: true });
  });

  it('reads files saved by Excel: semicolons, quotes, CRLF and blank rows', () => {
    const text = `\uFEFF${COLUMNS.join(';')}\r\nmy_key;"a;b""c=12345";https://api.example.com/v1;"وصف\nسطرين";كتابة;;;لا;\r\n;;;;;;;;\r\n`;
    const rows = parseImport(text, [])!;
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      line: 2,
      name: 'MY_KEY',
      value: 'a;b"c=12345',
      allowedHosts: ['api.example.com'],
      description: 'وصف\nسطرين',
      access: 'write',
      allowInServers: false,
      issues: [],
    });
    expect(parseCsv('a\tb\n1\t2')).toEqual([
      ['a', 'b'],
      ['1', '2'],
    ]);
  });

  it.each([
    ['my key,value-1234,a.example', 'name'],
    ['MY_KEY,short,a.example', 'value'],
    ['MY_KEY,put-the-value-here,a.example', 'value'],
    ['MY_KEY,1.23457E+17,a.example', 'excel'],
    ['MY_KEY,value-1234,', 'hosts'],
    ['MY_KEY,value-1234,a.example,,admin', 'access'],
    ['MY_KEY,value-1234,a.example,,read,query', 'placement'],
    ['MY_KEY,value-1234,a.example,,read,header', 'headerName'],
    ['MY_KEY,value-1234,a.example,,read,,,maybe', 'useInServers'],
    ['MY_KEY,value-1234,a.example,,read,,,no,30/06/2027', 'expires'],
    ['MY_KEY,value-1234,a.example,,read,,,no,2027-02-31', 'expires'],
    ['JWT_SECRET,value-1234,a.example', 'reserved'],
  ])('reports the problem in %s', (line, issue) => {
    expect(one(line).issues).toContain(issue);
    expect(vaultEn).toHaveProperty(`issue_${issue}`);
    expect(vaultAr).toHaveProperty(`issue_${issue}`);
  });

  it('marks repeated and existing names, and refuses other files', () => {
    const rows = parseImport(`${header}\nA_KEY,value-1234,a.example\nA_KEY,value-5678,a.example`, [
      'A_KEY',
    ])!;
    expect(rows.map((row) => row.issues)).toEqual([[], ['duplicate']]);
    expect(rows[0].exists).toBe(true);
    expect(parseImport('GITHUB_TOKEN=abc', [])).toBeNull();
  });
});
