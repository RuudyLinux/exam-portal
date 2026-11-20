/* eslint-disable @typescript-eslint/no-explicit-any --
 * Response bodies are untyped JSON in these tests. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import argon2 from 'argon2';
import { gunzipSync } from 'node:zlib';

import { startLiveApp, type LiveApp } from './helpers/live-app';
import { SebService } from '../src/modules/seb/seb.service';
import { computeSebHash } from '../src/modules/seb/seb-keys';

/**
 * Phase 6 gate, the parts that can be proven without a second machine
 * (docs/05, docs/04 §2):
 *   - a normal browser is refused with SEB_REQUIRED;
 *   - an edited .seb file (a different Config Key) is refused with SEB_KEY_MISMATCH;
 *   - a cookie copied out of SEB into Chrome is refused on the next request.
 *
 * What this cannot prove is that a real Safe Exam Browser, on a real lab
 * machine, sends these hashes in the form computed here. That needs the probe
 * page run inside SEB on that machine (docs/deployment.md).
 *
 * Opt-in with RUN_DB_TESTS=1.
 */
const enabled = process.env.RUN_DB_TESTS === '1' && !!process.env.DATABASE_URL;

const CONFIG_KEY = 'c'.repeat(64);
const EDITED_KEY = 'd'.repeat(64);
const BEK = 'b'.repeat(64);

describe.skipIf(!enabled)('Safe Exam Browser enforcement (live API)', () => {
  let live: LiveApp;
  let subjectId = 0;
  let classId = 0;
  let batchId = 0;
  let examId = '';
  let next = 0;
  const students: string[] = [];

  /** What SEB sends: hashes of the exact URL it requested. */
  const sebHeaders = (
    path: string,
    key = CONFIG_KEY,
    via: 'config' | 'bek' = 'config',
  ): Record<string, string> => {
    const url = `${live.base}/api/v1${path}`;
    return via === 'config'
      ? { 'X-SafeExamBrowser-ConfigKeyHash': computeSebHash(url, key) }
      : { 'X-SafeExamBrowser-RequestHash': computeSebHash(url, key) };
  };

  const take = () => {
    const s = students[next++];
    if (!s) throw new Error('ran out of fixture students');
    return s;
  };

  const start = (who: string, headers: Record<string, string> = {}, id = examId) =>
    live.api(who, 'POST', '/exam-session/start', { examId: id }, headers);

  const eventsFor = (id: string, type: string) =>
    live.prisma.securityEvent.findMany({
      where: { examId: BigInt(id), type },
      orderBy: { id: 'asc' },
    });

  async function makeExam(
    extra: object = {},
    keys?: { configKey?: string | null; browserExamKeys?: string[] },
  ) {
    const created = await live.api('admin', 'POST', '/exams', {
      name: `SEB exam ${Math.random().toString(36).slice(2, 7)}`,
      durationMinutes: 60,
      windowStart: new Date(Date.now() - 60_000).toISOString(),
      windowEnd: new Date(Date.now() + 3_600_000).toISOString(),
      passMarks: 0,
      rules: [{ subjectId, questionCount: 3 }],
      ...extra,
    });
    expect(created.status).toBe(201);
    const id = created.json.id as string;
    if (keys) {
      const put = await live.api('admin', 'PUT', `/exams/${id}/seb`, {
        configKey: keys.configKey ?? null,
        browserExamKeys: keys.browserExamKeys ?? [],
      });
      expect(put.status).toBe(200);
    }
    await live.api('admin', 'PUT', `/exams/${id}/assignments`, {
      targets: [{ type: 'BATCH', id: String(batchId) }],
    });
    expect((await live.api('admin', 'POST', `/exams/${id}/publish`)).status).toBe(200);
    return id;
  }

  beforeAll(async () => {
    live = await startLiveApp();
    const { prisma, tag } = live;
    await live.makeUser('admin');
    await live.makeUser('staff');
    await live.makeUser('student');

    subjectId = (
      await prisma.subject.create({
        data: { code: `${tag}Q`.toUpperCase().slice(0, 16), name: 'SEB subject' },
      })
    ).id;
    for (let i = 0; i < 8; i++) {
      await prisma.question.create({
        data: {
          subjectId,
          status: 'ACTIVE',
          body: `SEB question ${i} ${tag}`,
          createdById: live.creds.admin!.id,
          options: {
            create: [0, 1, 2].map((k) => ({ body: `o${k}`, isCorrect: k === 0, sortOrder: k })),
          },
        },
      });
    }
    classId = (await prisma.class.create({ data: { name: `${tag}-C`, academicYear: '2026' } })).id;
    batchId = (await prisma.batch.create({ data: { classId, name: `${tag}-B` } })).id;
    for (let i = 0; i < 30; i++) {
      const u = await prisma.user.create({
        data: {
          username: `${tag}_q${i}`,
          fullName: `SEB student ${i}`,
          role: 'STUDENT',
          passwordHash: await argon2.hash('x', { type: argon2.argon2id }),
          student: { create: { studentCode: `${tag}-Q${i}`, classId, batchId } },
        },
      });
      await live.sessionFor(u.id, `q${i}`);
      students.push(`q${i}`);
    }
    examId = await makeExam({}, { configKey: CONFIG_KEY, browserExamKeys: [BEK] });
  }, 180_000);

  afterAll(async () => {
    live.app.get(SebService).reset();
    await live.prisma.user.updateMany({
      where: { username: { startsWith: `${live.tag}_q` } },
      data: { status: 'INACTIVE', deletedAt: new Date() },
    });
    await live.close();
  });

  describe('the guard, on every exam request', () => {
    it('refuses a normal browser with SEB_REQUIRED and records it as critical evidence', async () => {
      const who = take();
      const r = await start(who);
      expect(r.status).toBe(403);
      expect(r.json.error.code).toBe('SEB_REQUIRED');

      const events = await eventsFor(examId, 'SEB_MISSING');
      expect(events.length).toBeGreaterThan(0);
      expect(events.at(-1)).toMatchObject({ severity: 'CRITICAL' });
      expect((events.at(-1)!.details as any).url).toContain('/api/v1/exam-session/start');
    });

    it('lets SEB in with a valid Config Key hash, and marks the session as verified', async () => {
      const who = take();
      const r = await start(who, sebHeaders('/exam-session/start'));
      expect(r.status).toBe(200);

      const id = r.json.sessionId as string;
      const view = await live.api(
        who,
        'GET',
        `/exam-session/${id}`,
        undefined,
        sebHeaders(`/exam-session/${id}`),
      );
      expect(view.status).toBe(200);
      await new Promise((res) => setTimeout(res, 100));
      const row = await live.prisma.examSession.findUniqueOrThrow({ where: { id: BigInt(id) } });
      expect(row.sebVerified).toBe(true);
    });

    it('also accepts a valid Browser Exam Key hash', async () => {
      const r = await start(take(), sebHeaders('/exam-session/start', BEK, 'bek'));
      expect(r.status).toBe(200);
    });

    it('refuses a cookie copied out of SEB into Chrome on its very next request (phase gate)', async () => {
      const who = take();
      const started = await start(who, sebHeaders('/exam-session/start'));
      const id = started.json.sessionId as string;

      // Inside SEB it works...
      const inside = await live.api(
        who,
        'GET',
        `/exam-session/${id}`,
        undefined,
        sebHeaders(`/exam-session/${id}`),
      );
      expect(inside.status).toBe(200);

      // ...the same cookie, pasted into Chrome (same credentials, no SEB headers), does not.
      for (const [method, path, body] of [
        ['GET', `/exam-session/${id}`, undefined],
        ['GET', `/exam-session/${id}/clock`, undefined],
        [
          'POST',
          `/exam-session/${id}/response`,
          { paperQuestionId: '1', selectedOptionIds: [], marked: false, revision: 1 },
        ],
        ['POST', `/exam-session/${id}/heartbeat`, {}],
        ['POST', `/exam-session/${id}/submit`, { confirm: true }],
      ] as const) {
        const r = await live.api(who, method, path, body);
        expect(r.status, `${method} ${path}`).toBe(403);
        expect(r.json.error.code).toBe('SEB_REQUIRED');
      }

      // And nothing was submitted by the refused attempt.
      const row = await live.prisma.examSession.findUniqueOrThrow({ where: { id: BigInt(id) } });
      expect(row.status).toBe('IN_PROGRESS');
    });

    it('refuses an edited .seb file (a different Config Key) with SEB_KEY_MISMATCH (phase gate)', async () => {
      const who = take();
      const r = await start(who, sebHeaders('/exam-session/start', EDITED_KEY));
      expect(r.status).toBe(403);
      expect(r.json.error.code).toBe('SEB_KEY_MISMATCH');

      const events = await eventsFor(examId, 'SEB_KEY_MISMATCH');
      expect(events.at(-1)).toMatchObject({ severity: 'CRITICAL' });
    });

    it('refuses a hash computed for a different route, so a captured header cannot be replayed', async () => {
      const who = take();
      const wrongRoute = sebHeaders('/exam-session/99999');
      const r = await start(who, wrongRoute);
      expect(r.status).toBe(403);
      expect(r.json.error.code).toBe('SEB_KEY_MISMATCH');
    });

    it('does not accept a Config Key hash where a Browser Exam Key hash is expected, or vice versa', async () => {
      const a = await start(take(), sebHeaders('/exam-session/start', BEK, 'config'));
      expect(a.json.error.code).toBe('SEB_KEY_MISMATCH');
      const b = await start(take(), sebHeaders('/exam-session/start', CONFIG_KEY, 'bek'));
      expect(b.json.error.code).toBe('SEB_KEY_MISMATCH');
    });

    it('records at most one event per student per half minute, so a refused route cannot be used to flood', async () => {
      const who = take();
      const before = (await eventsFor(examId, 'SEB_MISSING')).length;
      for (let i = 0; i < 6; i++) await start(who);
      const after = (await eventsFor(examId, 'SEB_MISSING')).length;
      expect(after - before).toBe(1);
    });

    it('fails closed when an exam demands SEB but has no key, even for a SEB client', async () => {
      const id = await makeExam({}); // requireSeb defaults to on; no keys set
      const r = await start(take(), sebHeaders('/exam-session/start'), id);
      expect(r.status).toBe(403);
      expect(r.json.error.message).toMatch(/not configured/i);
    });

    it('does not ask a normal browser for anything when the exam does not require SEB', async () => {
      const id = await makeExam({ requireSeb: false });
      expect((await start(take(), {}, id)).status).toBe(200);
    });

    it('applies a changed key straight away', async () => {
      const id = await makeExam({}, { configKey: CONFIG_KEY });
      const who = take();
      expect((await start(who, sebHeaders('/exam-session/start'), id)).status).toBe(200);

      await live.api('admin', 'PUT', `/exams/${id}/seb`, {
        configKey: EDITED_KEY,
        browserExamKeys: [],
      });
      const stale = await live.api(
        who,
        'GET',
        '/student/exams',
        undefined,
        sebHeaders('/student/exams'),
      );
      expect(stale.status).toBe(200); // the list is not an exam-session route

      const sid = (
        await live.api(
          who,
          'POST',
          '/exam-session/start',
          { examId: id },
          sebHeaders('/exam-session/start', EDITED_KEY),
        )
      ).json.sessionId;
      const oldKey = await live.api(
        who,
        'GET',
        `/exam-session/${sid}`,
        undefined,
        sebHeaders(`/exam-session/${sid}`, CONFIG_KEY),
      );
      expect(oldKey.json.error.code).toBe('SEB_KEY_MISMATCH');
      const newKey = await live.api(
        who,
        'GET',
        `/exam-session/${sid}`,
        undefined,
        sebHeaders(`/exam-session/${sid}`, EDITED_KEY),
      );
      expect(newKey.status).toBe(200);
    });

    it('still lets a student see their exam list and instructions in a normal browser', async () => {
      const who = take();
      expect((await live.api(who, 'GET', '/student/exams')).status).toBe(200);
      const info = await live.api(who, 'GET', `/student/exams/${examId}/instructions`);
      expect(info.status).toBe(200);
      expect(info.json.requireSeb).toBe(true); // so the screen can say why Start will be refused
    });
  });

  describe('admin configuration', () => {
    it('is admin-only', async () => {
      for (const who of ['staff', 'student']) {
        expect((await live.api(who, 'GET', `/exams/${examId}/seb`)).status, who).toBe(403);
        expect(
          (
            await live.api(who, 'PUT', `/exams/${examId}/seb`, {
              configKey: null,
              browserExamKeys: [],
            })
          ).status,
          who,
        ).toBe(403);
        expect(
          (
            await live.api(who, 'POST', `/exams/${examId}/seb/config`, {
              quitPassword: 'longenough1',
            })
          ).status,
          who,
        ).toBe(403);
      }
    });

    it('shows the keys, the start URL and the probe URL, with warnings when something is missing', async () => {
      const info = (await live.api('admin', 'GET', `/exams/${examId}/seb`)).json;
      expect(info).toMatchObject({
        requireSeb: true,
        configKey: CONFIG_KEY,
        browserExamKeys: [BEK],
      });
      expect(info.startUrl).toMatch(/\/student\/login$/);
      expect(info.probeUrl).toContain(`/seb-check/${examId}`);

      const bare = await makeExam({});
      const warned = (await live.api('admin', 'GET', `/exams/${bare}/seb`)).json;
      expect(warned.warnings.join(' ')).toMatch(/no key/i);
    });

    it('validates keys: 64 hex characters, normalized to lowercase, duplicates removed', async () => {
      const put = (b: object) => live.api('admin', 'PUT', `/exams/${examId}/seb`, b);
      expect((await put({ configKey: 'nothex', browserExamKeys: [] })).status).toBe(400);
      expect((await put({ configKey: CONFIG_KEY, browserExamKeys: ['short'] })).status).toBe(400);
      const ok = await put({
        configKey: CONFIG_KEY.toUpperCase(),
        browserExamKeys: [BEK.toUpperCase(), BEK],
      });
      expect(ok.status).toBe(200);
      expect(ok.json).toEqual({ configKey: CONFIG_KEY, browserExamKeys: [BEK] });
    });

    it('downloads a .seb file with the quit password hashed, and keeps the password out of the audit log', async () => {
      const password = 'Invigilator#Only9';
      const res = await fetch(`${live.base}/api/v1/exams/${examId}/seb/config`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          cookie: live.creds.admin!.cookie,
          'x-csrf-token': live.creds.admin!.csrf,
        },
        body: JSON.stringify({ quitPassword: password }),
      });
      expect(res.status).toBe(200);
      expect(res.headers.get('content-disposition')).toMatch(/attachment; filename=".*\.seb"/);
      const bytes = Buffer.from(await res.arrayBuffer());
      expect(bytes.subarray(0, 4).toString('ascii')).toBe('plnd');
      const xml = gunzipSync(bytes.subarray(4)).toString('utf8');
      expect(xml).toContain('<key>URLFilterRules</key>');
      expect(xml).toContain('<key>hashedQuitPassword</key>');
      expect(xml).not.toContain(password);

      await new Promise((r) => setTimeout(r, 300));
      const audit = await live.prisma.auditLog.findFirst({
        where: { action: 'exam.seb_config_download', entityId: examId },
        orderBy: { id: 'desc' },
      });
      expect(JSON.stringify(audit?.after)).not.toContain(password);
      expect(JSON.stringify(audit?.after)).toContain('[redacted]');
    });

    it('requires a quit password of real length', async () => {
      expect(
        (await live.api('admin', 'POST', `/exams/${examId}/seb/config`, { quitPassword: 'short' }))
          .status,
      ).toBe(400);
    });
  });

  describe('the probe a technician runs inside SEB on a lab machine', () => {
    const probe = (headers: Record<string, string> = {}, id = examId) =>
      fetch(`${live.base}/api/v1/seb/probe?examId=${id}`, { headers });

    it('needs no sign-in, and reports a missing SEB', async () => {
      const r = await probe();
      expect(r.status).toBe(200);
      expect(await r.json()).toMatchObject({
        sebRequired: true,
        keysConfigured: true,
        verdict: 'MISSING_HEADERS',
        via: null,
      });
    });

    it('reports success, and how, when SEB sends matching hashes', async () => {
      const url = `${live.base}/api/v1/seb/probe?examId=${examId}`;
      const viaConfig = await (
        await probe({ 'X-SafeExamBrowser-ConfigKeyHash': computeSebHash(url, CONFIG_KEY) })
      ).json();
      expect(viaConfig).toMatchObject({ verdict: 'OK', via: 'configKey' });
      const viaBek = await (
        await probe({ 'X-SafeExamBrowser-RequestHash': computeSebHash(url, BEK) })
      ).json();
      expect(viaBek).toMatchObject({ verdict: 'OK', via: 'browserExamKey' });
    });

    it('reports a mismatch, and shows the URL the server saw so a proxy rewrite is obvious', async () => {
      const r = (await (
        await probe({ 'X-SafeExamBrowser-ConfigKeyHash': 'e'.repeat(64) })
      ).json()) as { verdict: string; urlSeen: string };
      expect(r.verdict).toBe('KEY_MISMATCH');
      expect(r.urlSeen).toBe(`${live.base}/api/v1/seb/probe?examId=${examId}`);
    });

    it('never reveals a key', async () => {
      const text = JSON.stringify(await (await probe()).json());
      expect(text).not.toContain(CONFIG_KEY);
      expect(text).not.toContain(BEK);
    });

    it('rejects a bad or unknown exam id', async () => {
      expect((await probe({}, 'abc')).status).toBe(400);
      expect((await probe({}, '999999999')).status).toBe(404);
    });
  });
});
