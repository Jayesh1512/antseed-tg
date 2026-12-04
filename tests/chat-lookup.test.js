// Resolving a name to exactly one chat is a safety property, not a convenience: picking
// the wrong group drafts into the wrong conversation. These tests pin the three answers
// that matter — exact wins, unique partial is accepted, anything else refuses.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { matchDialogsByTitle } from '../packages/tg-reader/src/chat-lookup.js';

const dialogs = [
  { chatId: '-1001', title: 'Local AI Colony' },
  { chatId: '-1002', title: 'Local AI Jobs' },
  { chatId: '-1003', title: 'Partner - Antseed' },
  { chatId: '-1004', title: 'local ai colony' },
];

test('an exact title wins even when other titles contain it', () => {
  const hit = matchDialogsByTitle(dialogs, 'Partner - Antseed');
  assert.equal(hit.chatId, '-1003');
});

test('matching is case-insensitive', () => {
  const hit = matchDialogsByTitle([{ chatId: '-9', title: 'LOUD Group' }], 'loud group');
  assert.equal(hit.chatId, '-9');
});

test('a unique partial match is accepted', () => {
  const hit = matchDialogsByTitle(dialogs, 'antseed');
  assert.equal(hit.chatId, '-1003');
});

test('two candidates is ambiguity, not a coin flip', () => {
  assert.throws(() => matchDialogsByTitle(dialogs, 'local ai'), /ambiguous/);
});

test('no match refuses instead of returning the closest thing', () => {
  assert.throws(() => matchDialogsByTitle(dialogs, 'nothing here'), /no chat titled/);
});

test('an empty query is rejected', () => {
  assert.throws(() => matchDialogsByTitle(dialogs, '   '), /empty/);
});

test('an exact duplicate is still ambiguous — two chats can share a title', () => {
  const dup = [
    { chatId: '-1', title: 'Design' },
    { chatId: '-2', title: 'Design' },
  ];
  assert.throws(() => matchDialogsByTitle(dup, 'Design'), /ambiguous/);
});