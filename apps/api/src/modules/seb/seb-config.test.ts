import { describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { gunzipSync } from 'node:zlib';
import {
  PROHIBITED_PROCESSES,
  SEB_KEY_PATTERN,
  buildSebSettings,
  encodeSebFile,
  toPlist,
  urlFilterRules,
} from './seb-config';
import { SebService } from './seb.service';
import { sebUrlCandidates, verifySebRequest, computeSebHash } from './seb-keys';

const ORIGIN = 'http://192.168.1.100:3000';
const settings = () => buildSebSettings({ origin: ORIGIN, quitPassword: 'Invigilator#2026' });

describe('buildSebSettings', () => {
  it('points SEB at the student sign-in on the configured origin', () => {
    expect(settings().startURL).toBe(`${ORIGIN}/student/login`);
  });

  it('stores only the hash of the quit password, never the password', () => {
    const s = settings();
    expect(s.hashedQuitPassword).toBe(
      createHash('sha256').update('Invigilator#2026').digest('hex'),
    );
    expect(JSON.stringify(s)).not.toContain('Invigilator#2026');
    expect(toPlist(s)).not.toContain('Invigilator#2026');
  });

  it('applies the lock-downs the design asks for', () => {
    expect(settings()).toMatchObject({
      browserWindowAllowReload: false,
      allowSpellCheck: false,
      enableRightMouse: false,
      enablePrintScreen: false,
      allowVirtualMachine: false,
      allowScreenSharing: false,
      allowDisplayMirroring: false,
      allowQuit: true,
      sendBrowserExamKey: true,
      examSessionClearCookiesOnStart: true,
      URLFilterEnable: true,
      monitorProcesses: true,
    });
  });

  it('lists the prohibited processes', () => {
    const list = settings().prohibitedProcesses as { executable: string; active: boolean }[];
    expect(list.map((p) => p.executable)).toEqual([...PROHIBITED_PROCESSES]);
    expect(list.every((p) => p.active)).toBe(true);
    for (const name of ['teams', 'zoom', 'anydesk', 'teamviewer', 'discord']) {
      expect(list.some((p) => p.executable === name)).toBe(true);
    }
  });
});

describe('urlFilterRules', () => {
  const rules = urlFilterRules(ORIGIN);
  const allowed = (path: string) =>
    rules.some((r) => r.action === 1 && r.expression === `${ORIGIN}${path}`);
  const blocked = (path: string) =>
    rules.some((r) => r.action === 0 && r.expression === `${ORIGIN}${path}`);

  it('blocks the staff and admin interfaces and their APIs explicitly', () => {
    for (const path of [
      '/admin/*',
      '/staff/*',
      '/api/v1/exams/*',
      '/api/v1/results/*',
      '/api/v1/questions/*',
      '/api/v1/students/*',
    ]) {
      expect(blocked(path), path).toBe(true);
    }
  });

  it('allows the student application and only the API routes it needs', () => {
    for (const path of [
      '/student/*',
      '/exam/*',
      '/assets/*',
      '/api/v1/auth/*',
      '/api/v1/student/*',
      '/api/v1/exam-session/*',
      '/api/v1/media/*',
    ]) {
      expect(allowed(path), path).toBe(true);
    }
    expect(allowed('/api/v1/exams/*')).toBe(false);
    expect(allowed('/admin/*')).toBe(false);
  });

  it('lists every block before any allow, so an allow can never reopen one', () => {
    const lastBlock = rules.map((r) => r.action).lastIndexOf(0);
    const firstAllow = rules.map((r) => r.action).indexOf(1);
    expect(lastBlock).toBeLessThan(firstAllow);
  });

  it('keeps every rule on the configured origin', () => {
    expect(rules.every((r) => r.expression.startsWith(ORIGIN))).toBe(true);
    expect(rules.every((r) => r.active)).toBe(true);
  });
});

describe('the .seb file', () => {
  it('is the plain-data prefix followed by a gzipped plist', () => {
    const file = encodeSebFile(settings());
    expect(file.subarray(0, 4).toString('ascii')).toBe('plnd');
    const xml = gunzipSync(file.subarray(4)).toString('utf8');
    expect(xml).toBe(toPlist(settings()));
  });

  it('is a well-formed property list', () => {
    const xml = toPlist(settings());
    expect(xml.startsWith('<?xml version="1.0" encoding="UTF-8"?>')).toBe(true);
    expect(xml).toContain('<plist version="1.0">');
    expect(xml).toContain(`<key>startURL</key>\n  <string>${ORIGIN}/student/login</string>`);
    expect(xml).toContain('<key>URLFilterRules</key>');
    expect(xml.trimEnd().endsWith('</plist>')).toBe(true);

    // Every opened tag is closed (self-closing booleans excepted).
    const count = (re: RegExp) => (xml.match(re) ?? []).length;
    expect(count(/<dict>/g)).toBe(count(/<\/dict>/g));
    expect(count(/<array>/g)).toBe(count(/<\/array>/g));
  });

  it('escapes characters that would break or inject markup', () => {
    const xml = toPlist({ note: '<script>"a" & b</script>', flag: true, n: 3, r: 1.5 });
    expect(xml).toContain('&lt;script&gt;&quot;a&quot; &amp; b&lt;/script&gt;');
    expect(xml).not.toContain('<script>');
    expect(xml).toContain('<true/>');
    expect(xml).toContain('<integer>3</integer>');
    expect(xml).toContain('<real>1.5</real>');
  });

  it('writes keys in a stable order, so the same settings give the same bytes', () => {
    expect(encodeSebFile(settings()).equals(encodeSebFile(settings()))).toBe(true);
  });

  it('refuses a value it cannot represent rather than writing a broken file', () => {
    expect(() => toPlist({ x: undefined })).toThrow();
  });
});

describe('keys and URLs', () => {
  it('accepts exactly 64 lowercase hex characters as a key', () => {
    expect(SEB_KEY_PATTERN.test('a'.repeat(64))).toBe(true);
    expect(SEB_KEY_PATTERN.test('A'.repeat(64))).toBe(false);
    expect(SEB_KEY_PATTERN.test('a'.repeat(63))).toBe(false);
    expect(SEB_KEY_PATTERN.test('g'.repeat(64))).toBe(false);
  });

  it('offers both URL forms when a query string is present, one when it is not', () => {
    const parts = { protocol: 'http', host: '192.168.1.100:3000' };
    expect(sebUrlCandidates({ ...parts, path: '/api/v1/x?page=2' })).toEqual([
      'http://192.168.1.100:3000/api/v1/x?page=2',
      'http://192.168.1.100:3000/api/v1/x',
    ]);
    expect(sebUrlCandidates({ ...parts, path: '/api/v1/x' })).toEqual([
      'http://192.168.1.100:3000/api/v1/x',
    ]);
  });

  it('verifies a hash made over either URL form, and rejects one made over neither', () => {
    const key = 'a'.repeat(64);
    const urls = sebUrlCandidates({ protocol: 'http', host: 'h:3000', path: '/p?q=1' });
    const base = { url: urls, configKey: key, browserExamKeys: [] };
    expect(verifySebRequest({ ...base, configKeyHash: computeSebHash(urls[0]!, key) }).ok).toBe(
      true,
    );
    expect(verifySebRequest({ ...base, configKeyHash: computeSebHash(urls[1]!, key) }).ok).toBe(
      true,
    );
    expect(
      verifySebRequest({ ...base, configKeyHash: computeSebHash('http://h:3000/other', key) }).ok,
    ).toBe(false);
  });

  it('rebuilds the URL from the port-bearing Host header and the forwarded scheme', () => {
    const urls = SebService.urlsFor({
      headers: { host: '192.168.1.100:3000', 'x-forwarded-proto': 'https' },
      protocol: 'http',
      originalUrl: '/api/v1/exam-session/9',
    });
    expect(urls).toEqual(['https://192.168.1.100:3000/api/v1/exam-session/9']);
  });
});
