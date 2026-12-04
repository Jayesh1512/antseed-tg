import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cleanText, normalizeMessage, normalizeMessages, toIso, renderLine } from '../packages/tg-reader/src/normalize.js';

test('toIso converts unix seconds and refuses nonsense', () => {
  assert.equal(toIso(1790000000), '2026-09-21T14:13:20.000Z');
  assert.equal(toIso(0), null);
  assert.equal(toIso(undefined), null);
});

test('cleanText trims, collapses blank runs, and caps with an ellipsis', () => {
  assert.equal(cleanText('  hello  '), 'hello');
  assert.equal(cleanText('a\n\n\n\nb'), 'a\n\nb');
  const capped = cleanText('x'.repeat(50), 10);
  assert.equal(capped.length, 10);
  assert.ok(capped.endsWith('…'));
});

test('normalizeMessage strips the raw shape to what a model can use', () => {
  const out = normalizeMessage({
    id: 42,
    date: 1790000000,
    text: 'hello',
    from: { id: '900', firstName: 'Ravi', username: 'ravi' },
    replyToId: 41,
    threadId: 7,
    mediaKind: 'photo',
    out: false,
    entities: [{ offset: 0 }],      // must not survive
    peerWrapper: { odd: true },     // must not survive
  });
  assert.deepEqual(out, {
    messageId: 42,
    date: '2026-09-21T14:13:20.000Z',
    from: { id: '900', name: 'Ravi', username: 'ravi', isBot: false },
    text: 'hello',
    replyToId: 41,
    threadId: 7,
    mediaKind: 'photo',
  });
  assert.equal('entities' in out, false);
  assert.equal('isOut' in out, false, 'false must not be emitted — the shape stays small');
});

test('normalizeMessages drops rows without a usable id', () => {
  const rows = normalizeMessages([{ id: 0, text: 'x' }, { id: 5, text: 'y' }, null]);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].messageId, 5);
});

test('renderLine gives a one-line human preview', () => {
  const line = renderLine({ messageId: 1, date: '2026-09-21T14:13:20.000Z', from: { name: 'Ravi' }, text: 'hi' });
  assert.equal(line, '14:13 Ravi: hi');
  assert.equal(renderLine({ from: { name: 'Ravi' }, mediaKind: 'photo' }), '--:-- Ravi: [photo]');
});