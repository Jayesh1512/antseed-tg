// CONVENTIONS §3.3: conformance proves composability, this proves the module does what it
// claims. The resolver is the half of the Telegram problem that actually matters — a reply
// threaded to the wrong message is worse than no reply — so every ranking rule is pinned.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const MODULE_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', 'modules', 'tg-reply-target-module');
const MODULE_ID = 'antseed.tg_reply_target';

function call(input) {
  const request = JSON.stringify({ contract: '1.0', callId: 'c1', moduleId: MODULE_ID, op: 'run', input });
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['src/main.js'], { cwd: MODULE_DIR });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (d) => (stdout += d));
    child.stderr.on('data', (d) => (stderr += d));
    child.on('close', () => {
      try {
        resolve(JSON.parse(stdout));
      } catch {
        reject(new Error(`no envelope. stdout=${JSON.stringify(stdout)} stderr=${stderr.slice(0, 300)}`));
      }
    });
    child.stdin.end(request);
  });
}

const ME = { username: 'hermes_bot' };

test('a reply to our own message wins, with high confidence', async () => {
  const out = await call({
    me: ME,
    messages: [
      { messageId: 101, text: 'tracking this', isOut: true },
      { messageId: 102, text: 'thanks — can you take the deck?', replyToId: 101, fromName: 'Ravi' },
    ],
  });
  assert.equal(out.output.targetId, 102);
  assert.equal(out.output.reason, 'REPLY_TO_ME');
  assert.equal(out.output.confidence, 'high');
});

test('an @mention is picked over a bare question', async () => {
  const out = await call({
    me: ME,
    messages: [
      { messageId: 201, text: 'does anyone have the invite link?', fromName: 'Sam' },
      { messageId: 202, text: 'hey @hermes_bot are you around', fromName: 'Priya' },
    ],
  });
  assert.equal(out.output.targetId, 202);
  assert.equal(out.output.reason, 'MENTION');
});

test('a thread we have posted in counts, and is capped at medium confidence', async () => {
  const out = await call({
    me: ME,
    messages: [
      { messageId: 301, text: 'starting a topic', threadId: 300, fromName: 'Ravi' },
      { messageId: 302, text: 'in it', isOut: true, threadId: 300 },
      { messageId: 303, text: 'anyone looked at the schema', threadId: 300, fromName: 'Ravi' },
    ],
  });
  assert.equal(out.output.targetId, 303);
  assert.equal(out.output.reason, 'THREAD_MEMBER');
  assert.equal(out.output.confidence, 'medium');
});

test('our own messages are never candidates', async () => {
  const out = await call({ me: ME, messages: [{ messageId: 401, text: 'did I ask something?', isOut: true }] });
  assert.equal(out.output.targetId, null);
  assert.equal(out.output.reason, 'NO_CANDIDATE');
  assert.deepEqual(out.output.candidates, []);
});

test('chatter with nothing directed at us declines instead of inventing a target', async () => {
  const out = await call({
    me: ME,
    messages: [
      { messageId: 501, text: 'gm', fromName: 'Sam' },
      { messageId: 502, text: 'same', fromName: 'Ravi' },
    ],
  });
  assert.equal(out.output.targetId, null);
  assert.equal(out.output.confidence, 'none');
});

test('the newest wins inside one reason band', async () => {
  const out = await call({
    me: ME,
    messages: [
      { messageId: 601, text: '@hermes_bot first ping', fromName: 'A' },
      { messageId: 602, text: '@hermes_bot second ping', fromName: 'B' },
    ],
  });
  assert.equal(out.output.targetId, 602);
});

test('every candidate is returned, best first, so a human can override', async () => {
  const out = await call({
    me: ME,
    messages: [
      { messageId: 701, text: 'can you share it?', fromName: 'Sam' },
      { messageId: 702, text: 'hey @hermes_bot', fromName: 'Priya' },
      { messageId: 703, text: 'yes please', replyToId: 700, fromName: 'Ravi' },
      { messageId: 700, text: 'our earlier note', isOut: true },
    ],
  });
  assert.deepEqual(out.output.candidates.map((c) => c.why), ['REPLY_TO_ME', 'MENTION', 'QUESTION']);
  assert.equal(out.output.candidates[0].messageId, 703);
});

test('maxCandidates bounds the list without changing the pick', async () => {
  const out = await call({
    me: ME,
    options: { maxCandidates: 1 },
    messages: [
      { messageId: 801, text: 'is this on?', fromName: 'Sam' },
      { messageId: 802, text: '@hermes_bot ping', fromName: 'Priya' },
    ],
  });
  assert.equal(out.output.candidates.length, 1);
  assert.equal(out.output.targetId, 802);
});

test('input order does not matter — it sorts by messageId', async () => {
  const messages = [
    { messageId: 903, text: 'third', fromName: 'C' },
    { messageId: 901, text: 'first', fromName: 'A' },
    { messageId: 902, text: 'second @hermes_bot', fromName: 'B' },
  ];
  const out = await call({ me: ME, messages });
  assert.equal(out.output.targetId, 902);
});

test('the same input resolves identically twice', async () => {
  const input = { me: ME, messages: [{ messageId: 1, text: '@hermes_bot hi', fromName: 'A' }] };
  const [a, b] = await Promise.all([call(input), call(input)]);
  assert.deepEqual(a.output, b.output);
});