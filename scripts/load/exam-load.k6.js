/* global __ENV, __VU, open */
// k6 load test: N students sit one exam against a deployed server.
//
// NOT RUN in development (k6 was not installed there). The same flow, with the
// same assertions, is apps/api/test/load.integration.test.ts, which was run.
// Treat the first run of this file on lab hardware as its own test.
//
// Setup (once, on the server):
//   1. Create an exam with 300+ eligible students and publish it, SEB off.
//   2. Mint one session per student and write them to sessions.json as
//      [{ "cookie": "exam_sid=...", "csrf": "..." }, ...]. The API's SessionService
//      does this; the quickest route is a one-off script using the Nest
//      application context (see docs/06-hardening.md, "Load test").
//
// Run:
//   k6 run -e BASE=http://192.168.1.10:3000 -e EXAM_ID=42 -e VUS=300 scripts/load/exam-load.k6.js
import http from 'k6/http';
import { check, sleep } from 'k6';
import { SharedArray } from 'k6/data';
import { Trend } from 'k6/metrics';

const BASE = __ENV.BASE || 'http://localhost:3000';
const EXAM_ID = __ENV.EXAM_ID;
const VUS = Number(__ENV.VUS || 300);

const sessions = new SharedArray('sessions', () => JSON.parse(open('./sessions.json')));
const saveTime = new Trend('save_ms', true);

export const options = {
  scenarios: {
    exam: { executor: 'per-vu-iterations', vus: VUS, iterations: 1, maxDuration: '30m' },
  },
  thresholds: {
    http_req_failed: ['rate<0.001'],
    'http_req_duration{name:start}': ['p(95)<2000'],
    'http_req_duration{name:paper}': ['p(95)<2000'],
    'http_req_duration{name:save}': ['p(95)<1000'],
    'http_req_duration{name:submit}': ['p(95)<2000'],
  },
};

export default function () {
  const me = sessions[(__VU - 1) % sessions.length];
  const params = (name) => ({
    tags: { name },
    headers: {
      'Content-Type': 'application/json',
      Cookie: me.cookie,
      'X-CSRF-Token': me.csrf,
    },
  });
  const post = (name, path, body) =>
    http.post(`${BASE}/api/v1${path}`, JSON.stringify(body || {}), params(name));

  // Students do not all press Start in the same instant.
  sleep(Math.random() * 20);

  const start = post('start', '/exam-session/start', { examId: EXAM_ID });
  check(start, { started: (r) => r.status === 200 });
  const sessionId = start.json('sessionId');

  const paper = http.get(`${BASE}/api/v1/exam-session/${sessionId}`, params('paper'));
  check(paper, { 'paper served': (r) => r.status === 200 });
  const questions = paper.json('questions') || [];

  // Answer every question in order, a few seconds apart, with a heartbeat as the runner sends.
  questions.forEach((q, i) => {
    const pick = q.options[Math.floor(Math.random() * q.options.length)].id;
    const res = post('save', `/exam-session/${sessionId}/response`, {
      paperQuestionId: q.paperQuestionId,
      selectedOptionIds: [pick],
      marked: false,
      revision: 1,
      timeSpentMs: 3000,
    });
    saveTime.add(res.timings.duration);
    check(res, { saved: (r) => r.status === 200 && r.json('status') === 'applied' });
    if (i % 5 === 4) post('heartbeat', `/exam-session/${sessionId}/heartbeat`);
    sleep(1 + Math.random() * 3);
  });

  const done = post('submit', `/exam-session/${sessionId}/submit`, { confirm: true });
  check(done, { submitted: (r) => r.status === 200 });
}
