// CONVENTIONS §3.3: a module needs conformance (proved by lego_conform.py) *and* a
// behaviour test asserting it does what it claims. Conformance is composability, not
// correctness, so this file is the only place the rendering is actually checked.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const MODULE_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', 'modules', 'tg-commands-module');
const MODULE_ID = 'antseed.tg_commands';

const SNAPSHOT = {
  generatedAt: '2026-12-04T13:47:09.000Z',
  stages: [
    { name: 'sourcer', lastRunAt: '2026-12-04T12:36:00.000Z', status: 'ok' },
    { name: 'fixer', lastRunAt: '2026-12-04T12:41:00.000Z', status: 'warn', detail: '3 rows skipped' },
  ],
  pipeline: { companies: 287, scored: 240, contacts: 1600, draftsPending: 12, sentToday: 4 },
  drafts: [
    { code: 'r-7631', company: 'BlockRun AI', person: 'Vicky' },
    { code: 'r-4809', company: 'Ugly Cash', person: 'Josh' },
  ],
  replies: [{ company: 'Kite', person: 'lead 42', waitingOn: 'us' }],
};

/** Spawn the module the way an app does: one JSON envelope in, one out. */
function call(input, { callId = 'c1', moduleId = MODULE_ID } = {}) {
  const request = JSON.stringify({ contract: '1.0', callId, moduleId, op: 'run', input });
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['src/main.js'], { cwd: MODULE_DIR });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (d) => (stdout += d));
    child.stderr.on('data', (d) => (stderr += d));
    child.on('close', () => {
      try {
        resolve({ envelope: JSON.parse(stdout), stdout, stderr });
      } catch {
        reject(new Error(`module produced no envelope. stdout=${JSON.stringify(stdout)} stderr=${stderr.slice(0, 300)}`));
      }
    });
    child.stdin.end(request);
  });
}

test('/status renders one line per stage with the clock as HH:MM', async () => {
  const { envelope } = await call({ command: 'status', snapshot: SNAPSHOT });
  assert.equal(envelope.status, 'ok');
  assert.equal(
    envelope.output.text,
    'status · read 13:47\nsourcer 12:36 ok\nfixer 12:41 warn — 3 rows skipped',
  );
});

test('/pipeline renders the five counts', async () => {
  const { envelope } = await call({ command: 'pipeline', snapshot: SNAPSHOT });
  assert.equal(
    envelope.output.text,
    'pipeline\n287 companies · 240 scored · 1600 contacts\n12 drafts pending · 4 sent today',
  );
});

test('/drafts groups by company and keeps the person', async () => {
  const { envelope } = await call({ command: 'drafts', snapshot: SNAPSHOT });
  assert.equal(
    envelope.output.text,
    'drafts · 2 pending\nBlockRun AI (1)\n  r-7631 · Vicky\nUgly Cash (1)\n  r-4809 · Josh',
  );
});

test('/replies says who owes the next message', async () => {
  const { envelope } = await call({ command: 'replies', snapshot: SNAPSHOT });
  assert.equal(envelope.output.text, 'replies · 1 open\nKite · lead 42 · we owe a reply');
});

test('an unknown command answers with the help hint and says it was unknown', async () => {
  const { envelope } = await call({ command: 'bogus', snapshot: SNAPSHOT });
  assert.equal(envelope.output.known, false);
  assert.equal(envelope.output.text, 'Unknown command. /help');
});

test('the reply is capped and says so rather than ending mid-word', async () => {
  const many = Array.from({ length: 40 }, (_, i) => ({ code: `r-${1000 + i}`, company: `Company ${i}`, person: 'Someone' }));
  const { envelope } = await call({ command: 'drafts', snapshot: { ...SNAPSHOT, drafts: many }, options: { limit: 40, maxChars: 300 } });
  assert.equal(envelope.output.truncated, true);
  assert.ok(envelope.output.text.length <= 300, `text was ${envelope.output.text.length} chars`);
  assert.match(envelope.output.text, /truncated/);
});

test('the same snapshot renders identically twice — determinism is the point', async () => {
  const a = await call({ command: 'status', snapshot: SNAPSHOT });
  const b = await call({ command: 'status', snapshot: SNAPSHOT });
  assert.equal(a.envelope.output.text, b.envelope.output.text);
});

test('the callId is echoed and stdout carries nothing but the envelope', async () => {
  const { envelope, stdout } = await call({ command: 'help', snapshot: SNAPSHOT }, { callId: 'abc-123' });
  assert.equal(envelope.callId, 'abc-123');
  assert.equal(stdout.trim().split('\n').length, 1, 'stdout must be exactly one JSON object');
});

test('a wrong moduleId is refused as a usage error, not processed', async () => {
  const { envelope } = await call({ command: 'help', snapshot: SNAPSHOT }, { moduleId: 'antseed.other' });
  assert.equal(envelope.status, 'error');
  assert.equal(envelope.error.code, 'MODULE_ID_MISMATCH');
});

test('an empty snapshot still answers instead of crashing', async () => {
  const { envelope } = await call({ command: 'status', snapshot: {} });
  assert.equal(envelope.status, 'ok');
  assert.equal(envelope.output.text, 'status · no stage data in the snapshot');
});