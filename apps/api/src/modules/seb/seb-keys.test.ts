import { describe, it, expect } from 'vitest';
import { buildSebUrl, computeSebHash, hashesMatch, verifySebRequest } from './seb-keys';

const URL = 'http://192.168.1.100:3000/api/v1/exam-session/42';
const CONFIG_KEY = 'a'.repeat(64);
const BEK = 'b'.repeat(64);

describe('computeSebHash', () => {
  it('is SHA256(url + key) in lowercase hex', () => {
    const hash = computeSebHash(URL, CONFIG_KEY);
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
  });

  it('changes when the config key changes — an edited .seb file must not verify', () => {
    expect(computeSebHash(URL, CONFIG_KEY)).not.toBe(computeSebHash(URL, 'c'.repeat(64)));
  });

  it('changes when the URL changes — a hash is not replayable across routes', () => {
    expect(computeSebHash(URL, CONFIG_KEY)).not.toBe(computeSebHash(`${URL}/submit`, CONFIG_KEY));
  });
});

describe('hashesMatch', () => {
  it('matches identical digests', () => {
    const h = computeSebHash(URL, CONFIG_KEY);
    expect(hashesMatch(h, h)).toBe(true);
  });

  it('is case- and whitespace-insensitive', () => {
    const h = computeSebHash(URL, CONFIG_KEY);
    expect(hashesMatch(h, ` ${h.toUpperCase()} `)).toBe(true);
  });

  it('rejects a length mismatch instead of throwing', () => {
    expect(hashesMatch('abc', computeSebHash(URL, CONFIG_KEY))).toBe(false);
  });

  it('rejects empty input', () => {
    expect(hashesMatch('', '')).toBe(false);
  });
});

describe('buildSebUrl', () => {
  it('drops the query string', () => {
    expect(
      buildSebUrl({ protocol: 'http', host: '192.168.1.100:3000', path: '/api/v1/x?page=2' }),
    ).toBe('http://192.168.1.100:3000/api/v1/x');
  });
});

describe('verifySebRequest', () => {
  const base = { url: URL, configKey: CONFIG_KEY, browserExamKeys: [BEK] };

  it('accepts a valid Config Key hash', () => {
    const r = verifySebRequest({ ...base, configKeyHash: computeSebHash(URL, CONFIG_KEY) });
    expect(r).toEqual({ ok: true, via: 'configKey' });
  });

  it('accepts a valid Browser Exam Key hash', () => {
    const r = verifySebRequest({ ...base, requestHash: computeSebHash(URL, BEK) });
    expect(r).toEqual({ ok: true, via: 'browserExamKey' });
  });

  it('rejects a request with no SEB headers — this is plain Chrome', () => {
    expect(verifySebRequest(base)).toEqual({ ok: false, reason: 'MISSING_HEADERS' });
  });

  it('rejects a tampered config', () => {
    const r = verifySebRequest({ ...base, configKeyHash: computeSebHash(URL, 'tampered') });
    expect(r).toEqual({ ok: false, reason: 'KEY_MISMATCH' });
  });

  it('rejects a hash computed for a different URL — no cross-route replay', () => {
    const r = verifySebRequest({
      ...base,
      configKeyHash: computeSebHash('http://192.168.1.100:3000/other', CONFIG_KEY),
    });
    expect(r).toEqual({ ok: false, reason: 'KEY_MISMATCH' });
  });

  it('reports NOT_CONFIGURED when the exam has no keys set', () => {
    const r = verifySebRequest({
      url: URL,
      configKey: null,
      browserExamKeys: [],
      configKeyHash: 'x'.repeat(64),
    });
    expect(r).toEqual({ ok: false, reason: 'NOT_CONFIGURED' });
  });
});
