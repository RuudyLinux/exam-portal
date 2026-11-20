import { createHash } from 'node:crypto';
import { gzipSync } from 'node:zlib';

/**
 * Safe Exam Browser configuration generator (docs/04 §2, "Configuration deliverable").
 *
 * HONESTY NOTE. This produces a settings file in SEB's plist format with the
 * lock-downs the design asks for. It has been checked for being well formed and
 * for containing the intended values; it has NOT been loaded into a real SEB
 * from this codebase's tests. SEB versions differ in key names and defaults, so
 * the file must be opened once in SEB's own Config Tool, reviewed, and tested on
 * a lab machine with the probe page before exam day (docs/deployment.md).
 *
 * The Config Key is deliberately not computed here. SEB computes it over the
 * complete, normalized settings including every default it fills in, so a hash
 * calculated from this partial dictionary would not match what SEB sends, and a
 * wrong key would lock every student out. The Admin copies the real one from
 * SEB's tooling instead.
 */

export interface UrlRule {
  action: 0 | 1; // 0 = block, 1 = allow
  active: boolean;
  expression: string;
  expressionIsRegex: boolean;
}

export interface SebConfigInput {
  /** Scheme, host and port students type, e.g. http://192.168.1.100:3000 */
  origin: string;
  /** Where SEB opens. */
  startPath?: string;
  /** Set by the invigilator; never stored, only its hash goes in the file. */
  quitPassword: string;
}

/** Processes SEB should refuse to run beside the exam (docs/04 monitorProcesses). */
export const PROHIBITED_PROCESSES = [
  'teams',
  'zoom',
  'anydesk',
  'teamviewer',
  'discord',
  'obs64',
  'obs32',
] as const;

/**
 * The URL filter: the student application and the API routes it needs, and
 * nothing else. Block rules for the staff and admin interfaces are listed
 * explicitly as well, as belt and braces; the server-side role checks remain the
 * real boundary.
 */
export function urlFilterRules(origin: string): UrlRule[] {
  const rule = (action: 0 | 1, path: string): UrlRule => ({
    action,
    active: true,
    expression: `${origin}${path}`,
    expressionIsRegex: false,
  });

  return [
    // Blocked first, so an allow pattern can never accidentally reopen them.
    rule(0, '/admin'),
    rule(0, '/admin/*'),
    rule(0, '/staff'),
    rule(0, '/staff/*'),
    rule(0, '/api/v1/exams'),
    rule(0, '/api/v1/exams/*'),
    rule(0, '/api/v1/rbac/*'),
    rule(0, '/api/v1/staff/*'),
    rule(0, '/api/v1/students/*'),
    rule(0, '/api/v1/questions/*'),
    rule(0, '/api/v1/results/*'),

    rule(1, '/'),
    rule(1, '/index.html'),
    rule(1, '/assets/*'),
    rule(1, '/favicon*'),
    rule(1, '/student/*'),
    rule(1, '/change-password'),
    rule(1, '/exam/*'),
    rule(1, '/seb-check/*'),
    rule(1, '/api/v1/auth/*'),
    rule(1, '/api/v1/student/*'),
    rule(1, '/api/v1/exam-session/*'),
    rule(1, '/api/v1/media/*'),
    rule(1, '/api/v1/seb/probe'),
    rule(1, '/socket.io/*'),
  ];
}

export function buildSebSettings(input: SebConfigInput): Record<string, unknown> {
  const startUrl = `${input.origin}${input.startPath ?? '/student/login'}`;

  return {
    startURL: startUrl,
    // Only the hash of the quit password is written to the file.
    hashedQuitPassword: createHash('sha256').update(input.quitPassword, 'utf8').digest('hex'),
    allowQuit: true,
    ignoreExitKeys: true,

    // Send the Browser Exam Key and Config Key headers the server verifies.
    sendBrowserExamKey: true,

    // A refresh is a reconnection path handled by the server, not a user action.
    browserWindowAllowReload: false,
    allowSpellCheck: false,
    allowDictionaryLookup: false,
    enableRightMouse: false,
    enablePrintScreen: false,
    allowVirtualMachine: false,
    allowScreenSharing: false,
    allowSiri: false,
    allowDisplayMirroring: false,
    allowedDisplaysMaxNumber: 1,
    allowBrowsingBackForward: false,
    newBrowserWindowByLinkPolicy: 0,
    newBrowserWindowByScriptPolicy: 0,
    enableBrowserWindowToolbar: false,
    showTaskBar: false,
    showReloadButton: false,
    showNavigationButtons: false,
    enableZoomPage: false,
    enableZoomText: false,

    // A cookie from an earlier or other session must not carry into the exam.
    examSessionClearCookiesOnStart: true,
    examSessionClearCookiesOnEnd: true,

    monitorProcesses: true,
    prohibitedProcesses: PROHIBITED_PROCESSES.map((name) => ({
      active: true,
      currentUser: true,
      description: `Not permitted during an exam: ${name}`,
      executable: name,
      windowHandling: 1,
    })),

    URLFilterEnable: true,
    URLFilterEnableContentFilter: false,
    URLFilterRules: urlFilterRules(input.origin),

    originatorName: 'Exam Portal',
  };
}

// ── plist serialization ──────────────────────────────────────────────────────

const xmlEscape = (s: string): string =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

function plistValue(v: unknown, indent: string): string {
  if (typeof v === 'string') return `${indent}<string>${xmlEscape(v)}</string>\n`;
  if (typeof v === 'boolean') return `${indent}<${v ? 'true' : 'false'}/>\n`;
  if (typeof v === 'number') {
    return Number.isInteger(v)
      ? `${indent}<integer>${v}</integer>\n`
      : `${indent}<real>${v}</real>\n`;
  }
  if (Array.isArray(v)) {
    return `${indent}<array>\n${v.map((x) => plistValue(x, `${indent}  `)).join('')}${indent}</array>\n`;
  }
  if (v && typeof v === 'object') return plistDict(v as Record<string, unknown>, indent);
  throw new Error(`Cannot serialize ${typeof v} to a plist`);
}

function plistDict(obj: Record<string, unknown>, indent: string): string {
  const keys = Object.keys(obj).sort((a, b) => a.localeCompare(b, 'en', { sensitivity: 'base' }));
  const body = keys
    .map((k) => `${indent}  <key>${xmlEscape(k)}</key>\n${plistValue(obj[k], `${indent}  `)}`)
    .join('');
  return `${indent}<dict>\n${body}${indent}</dict>\n`;
}

export function toPlist(settings: Record<string, unknown>): string {
  return (
    '<?xml version="1.0" encoding="UTF-8"?>\n' +
    '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n' +
    '<plist version="1.0">\n' +
    plistDict(settings, '') +
    '</plist>\n'
  );
}

/** A plain (unencrypted) .seb file: the prefix "plnd" followed by the gzipped plist. */
export function encodeSebFile(settings: Record<string, unknown>): Buffer {
  return Buffer.concat([
    Buffer.from('plnd', 'ascii'),
    gzipSync(Buffer.from(toPlist(settings), 'utf8')),
  ]);
}

/** 64 lowercase hex characters: the form of both the Config Key and a Browser Exam Key. */
export const SEB_KEY_PATTERN = /^[0-9a-f]{64}$/;
