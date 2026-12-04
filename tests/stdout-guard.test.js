// The guard exists because teleproto logs its startup banner to stdout, which is the
// MCP wire. These tests prove the routing rule, and prove the banner no longer reaches
// the wire in a real process.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { makeGuardedWrite } from '../packages/tg-reader/src/stdout-guard.js';

function recorder() {
  const chunks = [];
  return {
    chunks,
    write(chunk) {
      chunks.push(typeof chunk === 'string' ? chunk : Buffer.from(chunk).toString('utf8'));
      return true;
    },
  };
}

test('a JSON-RPC frame goes to stdout untouched', () => {
  const stdout = recorder();
  const stderr = recorder();
  const write = makeGuardedWrite({ stdout, stderr });
  const frame = `${JSON.stringify({ jsonrpc: '2.0', id: 1, result: {} })}\n`;

  write(frame);

  assert.deepEqual(stdout.chunks, [frame]);
  assert.deepEqual(stderr.chunks, []);
});

test('library chatter is rerouted to stderr, not the wire', () => {
  const stdout = recorder();
  const stderr = recorder();
  const write = makeGuardedWrite({ stdout, stderr });

  write('[2026-12-04T15:35:03.911] [INFO] - [Running teleproto version 1.236.0]\n');

  assert.deepEqual(stdout.chunks, [], 'stdout must stay empty');
  assert.equal(stderr.chunks.length, 1);
  assert.match(stderr.chunks[0], /teleproto version/);
});

test('the write callback still fires when a chunk is diverted', () => {
  const stdout = recorder();
  const stderr = recorder();
  const write = makeGuardedWrite({ stdout, stderr });
  let called = false;

  write('noise\n', undefined, () => {
    called = true;
  });

  assert.equal(called, true, 'a diverted write must not hang an awaiting caller');
});

test('a trailing newline on its own is passed through', () => {
  const stdout = recorder();
  const stderr = recorder();
  const write = makeGuardedWrite({ stdout, stderr });

  write('\n');

  assert.deepEqual(stdout.chunks, ['\n']);
  assert.deepEqual(stderr.chunks, []);
});

test('importing teleproto in a real process leaves stdout empty', async () => {
  const script = `
    import '@antseed/tg-reader/stdout-guard';
    const { TelegramClient, sessions } = await import('teleproto');
    new TelegramClient(new sessions.StringSession(''), 1, 'x', { connectionRetries: 0 });
    process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: 9, result: { ok: true } }) + '\\n');
  `;

  const child = spawn(process.execPath, ['--input-type=module', '-e', script], {
    stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, ANTSEED_TG_ALLOW_STDOUT_NOISE: '' },
  });

  let out = '';
  let err = '';
  child.stdout.on('data', (d) => (out += d));
  child.stderr.on('data', (d) => (err += d));
  const code = await new Promise((resolve) => child.on('close', resolve));

  assert.equal(code, 0, `child exited ${code}: ${err}`);
  const lines = out.split('\n').filter(Boolean);
  assert.equal(lines.length, 1, `stdout had ${lines.length} lines: ${JSON.stringify(lines)}`);
  assert.equal(JSON.parse(lines[0]).result.ok, true);
  assert.match(err, /teleproto version/, 'the banner should have been diverted to stderr');
});