import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validateDraft, buildDraftRequest, DraftError } from '../packages/tg-reader/src/drafts.js';

test('a normal draft validates and keeps its thread', () => {
  const out = buildDraftRequest({ chatId: '-1001', text: '  hello there  ', replyToMessageId: 42 });
  assert.equal(out.text, 'hello there');
  assert.equal(out.replyToMessageId, 42);
  assert.equal(out.threaded, true);
  assert.equal(out.replacesExisting, false);
});

test('an empty draft is rejected — that call would clear the draft instead', () => {
  const check = validateDraft({ text: '   ' });
  assert.equal(check.ok, false);
  assert.match(check.problems[0], /clears one/);
  assert.throws(() => buildDraftRequest({ chatId: 'x', text: '  ' }), DraftError);
});

test('a draft over the Telegram ceiling is rejected, not truncated', () => {
  const check = validateDraft({ text: 'x'.repeat(4097) });
  assert.equal(check.ok, false);
  assert.match(check.problems[0], /limit is 4096/);
});

test('non-integer reply ids are rejected rather than coerced', () => {
  assert.equal(validateDraft({ text: 'hi', replyToMessageId: 0 }).ok, false);
  assert.equal(validateDraft({ text: 'hi', replyToMessageId: 'abc' }).ok, false);
  assert.equal(validateDraft({ text: 'hi', replyToMessageId: 7.5 }).ok, false);
});

test('an existing draft is reported, never overwritten silently', () => {
  const out = buildDraftRequest({ chatId: '-1001', text: 'hi', hasExistingDraft: true });
  assert.equal(out.replacesExisting, true);
  assert.equal(out.threaded, false, 'a floating draft is allowed, but it is declared unthreaded');
});