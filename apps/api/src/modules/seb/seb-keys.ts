import { createHash, timingSafeEqual } from 'node:crypto';

/**
 * Safe Exam Browser request-header verification (docs/04 §2).
 *
 * SEB sends, on every request to a configured exam URL:
 *   X-SafeExamBrowser-ConfigKeyHash = SHA256(fullRequestURL + ConfigKey)
 *   X-SafeExamBrowser-RequestHash   = SHA256(fullRequestURL + BrowserExamKey)
 *
 * The Config Key is derived from the .seb settings file, so a student who edits
 * the configuration to re-enable the taskbar produces a different hash. The
 * Browser Exam Key additionally binds to the SEB binary, catching a patched build.
 *
 * Pointing SEB at a URL without verifying these headers proves nothing — plain
 * Chrome can open the same URL.
 */

export const SEB_CONFIG_KEY_HEADER = 'x-safeexambrowser-configkeyhash';
export const SEB_REQUEST_HASH_HEADER = 'x-safeexambrowser-requesthash';

/** SHA256(url + key), lowercase hex — the exact form SEB computes. */
export function computeSebHash(url: string, key: string): string {
  return createHash('sha256')
    .update(url + key, 'utf8')
    .digest('hex');
}

/** Constant-time compare of two hex digests. Length mismatch is a plain false. */
export function hashesMatch(a: string, b: string): boolean {
  const left = Buffer.from(a.trim().toLowerCase(), 'utf8');
  const right = Buffer.from(b.trim().toLowerCase(), 'utf8');
  if (left.length !== right.length || left.length === 0) return false;
  return timingSafeEqual(left, right);
}

/**
 * The URL SEB hashes is the absolute request URL *without* the query string.
 * Reconstructed from the proxied request, since nginx sits in front of the API.
 */
export function buildSebUrl(parts: { protocol: string; host: string; path: string }): string {
  const path = parts.path.split('?')[0] ?? parts.path;
  return `${parts.protocol}://${parts.host}${path}`;
}

/**
 * Every URL form SEB might have hashed for one request. SEB documents the hashed
 * URL as the absolute request URL without the fragment; some builds and versions
 * differ on whether the query string is part of it. Offering both is safe: a hash
 * is only accepted if it matches a secret the attacker does not have, so trying
 * two candidate URLs does not weaken anything.
 */
export function sebUrlCandidates(parts: {
  protocol: string;
  host: string;
  path: string;
}): string[] {
  const withoutFragment = parts.path.split('#')[0] ?? parts.path;
  const full = `${parts.protocol}://${parts.host}${withoutFragment}`;
  const bare = buildSebUrl(parts);
  return full === bare ? [bare] : [full, bare];
}

export interface SebVerificationInput {
  /** One URL, or the candidates from `sebUrlCandidates`. */
  url: string | string[];
  configKeyHash?: string;
  requestHash?: string;
  /** The exam's Config Key, derived from its .seb file. */
  configKey: string | null;
  /** Accepted Browser Exam Keys for this exam. */
  browserExamKeys: string[];
}

export type SebVerificationResult =
  | { ok: true; via: 'configKey' | 'browserExamKey' }
  | { ok: false; reason: 'MISSING_HEADERS' | 'KEY_MISMATCH' | 'NOT_CONFIGURED' };

export function verifySebRequest(input: SebVerificationInput): SebVerificationResult {
  const { configKeyHash, requestHash, configKey, browserExamKeys } = input;
  const urls = Array.isArray(input.url) ? input.url : [input.url];

  if (!configKeyHash && !requestHash) return { ok: false, reason: 'MISSING_HEADERS' };
  if (!configKey && browserExamKeys.length === 0) return { ok: false, reason: 'NOT_CONFIGURED' };

  for (const url of urls) {
    if (configKeyHash && configKey && hashesMatch(computeSebHash(url, configKey), configKeyHash)) {
      return { ok: true, via: 'configKey' };
    }
    if (requestHash) {
      for (const bek of browserExamKeys) {
        if (hashesMatch(computeSebHash(url, bek), requestHash)) {
          return { ok: true, via: 'browserExamKey' };
        }
      }
    }
  }

  return { ok: false, reason: 'KEY_MISMATCH' };
}
