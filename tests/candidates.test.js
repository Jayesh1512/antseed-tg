import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  WHY,
  classify,
  buildCandidates,
  mentionsUsername,
  looksLikeQuestion,
} from '../packages/tg-reader/src/candidates.js';
import { normalizeMessages } from '../packages/tg-reader/src/normalize.js';
import { fixtureChat } from './fake-port.js';

const ctxFor = (rows) => ({
  username: 'hermes_bot',
  selfMessageIds: new Set(rows.filter((m) => m.isOut).map((m) => m.messageId)),
  myThreadIds: new Set(rows.filter((m) => m.isOut && m.threadId).map((m) => m.threadId)),
});

test('a reply to our own message outranks everything', () => {
  const rows = normalizeMessages(fixtureChat().messages);
  const ctx = ctxFor(rows);
  const reply = rows.find((m) => m.messageId === 102);
  assert.equal(classify(reply, ctx), WHY.REPLY_TO_ME);
});

test('our own messages are never candidates', () => {
  const rows = normalizeMessages(fixtureChat().messages);
  const ctx = ctxFor(rows);
  const mine = rows.find((m) => m.messageId === 101);
  assert.equal(classify(mine, ctx), null);
});

test('mention matching is case-insensitive and needs the @', () => {
  assert.equal(mentionsUsername('hey @Hermes_Bot are you there', 'hermes_bot'), true);
  assert.equal(mentionsUsername('hey hermes_bot', 'hermes_bot'), false);
  assert.equal(mentionsUsername('anything', undefined), false);
});

test('question detection covers trailing marks and interrogative openers', () => {
  assert.equal(looksLikeQuestion('does anyone have the invite link?'), true);
  assert.equal(looksLikeQuestion('Can you share the deck'), true);
  assert.equal(looksLikeQuestion('gm'), false);
  assert.equal(looksLikeQuestion('same'), false);
});

test('buildCandidates ranks reply_to_me > mention > thread_member > question', () => {
  const rows = normalizeMessages(fixtureChat().messages);
  const { candidates } = buildCandidates(rows, ctxFor(rows));
  const order = candidates.map((c) => `${c.messageId}:${c.why}`);
  // 100 and 109 are both in the thread we are already in, so they rank as
  // thread_member (newest first) and still beat a bare question.
  assert.deepEqual(order, [
    '102:reply_to_me',
    '103:mention',
    '109:thread_member',
    '100:thread_member',
    '104:question',
  ]);
});

test('the digest keeps enough of a long message to act on', () => {
  // Regression: samples were cut at 90 chars, which turned a real operations report into
  // an unusable fragment — the reason a live read produced nothing draftable.
  const long = 'PH batch watch 15:40 IST - sourcer intake stalled: ' + 'detail '.repeat(200);
  const rows = normalizeMessages([
    { id: 1, date: 1790000000, text: long, from: { id: '9', firstName: 'hermes_bot', isBot: true } },
  ]);
  const { candidates, digest } = buildCandidates(rows, {});
  assert.equal(candidates.length, 0);
  assert.equal(digest.botMessages, 1);
  assert.ok(digest.samples[0].text.length > 500, `sample was ${digest.samples[0].text.length} chars`);
  assert.equal(digest.samples[0].fromBot, true);
  assert.equal(digest.samples[0].truncated, true, 'a cut sample must say it was cut');
});

test('noise collapses into one digest line, not into the candidates', () => {
  const rows = normalizeMessages(fixtureChat().messages);
  const { candidates, digest } = buildCandidates(rows, ctxFor(rows));
  const ids = candidates.map((c) => c.messageId);
  for (const noisy of [105, 106, 107, 108]) assert.equal(ids.includes(noisy), false);
  // 101 is our own message and 110 replies to a parent outside this window; neither is
  // a candidate without the service's parent lookup, so both land in the digest.
  assert.equal(digest.otherMessages, 6);
  assert.equal(digest.otherMentions, 1);
  assert.equal(digest.repliesToYou, 1);
  assert.ok(digest.samples.length <= 3);
  assert.ok(digest.oldest < digest.newest);
});

test('reply-to-me is detected even when the parent is outside the window', () => {
  const rows = normalizeMessages(fixtureChat().messages);
  const ctx = { username: 'hermes_bot', selfMessageIds: new Set([500]), myThreadIds: new Set() };
  const m = rows.find((x) => x.messageId === 110);
  assert.equal(classify(m, ctx), WHY.REPLY_TO_ME);
});