import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cursorOf, hasUnread, rankDialogs, planChat } from '../packages/tg-reader/src/unread.js';

const dialog = (over = {}) => ({
  chatId: '-1001',
  title: 'x',
  type: 'supergroup',
  unreadCount: 0,
  unreadMentions: 0,
  readInboxMaxId: 100,
  topMessageId: 100,
  hasDraft: false,
  muted: false,
  ...over,
});

test('the cursor is Telegram read position, not a private watermark', () => {
  assert.equal(cursorOf(dialog({ readInboxMaxId: 55 })), 55);
  assert.equal(cursorOf({}), 0);
});

test('unread is true when the top message is past the read position', () => {
  assert.equal(hasUnread(dialog({ topMessageId: 101, unreadCount: 1 })), true);
  assert.equal(hasUnread(dialog({ topMessageId: 100 })), false);
  assert.equal(hasUnread(dialog({ topMessageId: 120, readInboxMaxId: 120, unreadCount: 0 })), false);
});

test('ranking puts mentions first, then volume', () => {
  const rows = rankDialogs([
    dialog({ chatId: 'a', unreadMentions: 0, unreadCount: 40, topMessageId: 140 }),
    dialog({ chatId: 'b', unreadMentions: 2, unreadCount: 3, topMessageId: 103 }),
    dialog({ chatId: 'c', unreadMentions: 0, unreadCount: 5, topMessageId: 105 }),
    dialog({ chatId: 'd', unreadCount: 0, topMessageId: 100 }),
  ]);
  assert.deepEqual(rows.map((d) => d.chatId), ['b', 'a', 'c']);
});

test('muted chats stay in the ranking unless asked to exclude them', () => {
  const rows = [dialog({ chatId: 'm', muted: true, unreadCount: 2, topMessageId: 102 })];
  assert.equal(rankDialogs(rows).length, 1);
  assert.equal(rankDialogs(rows, { includeMuted: false }).length, 0);
});

test('planChat reports the backlog it is not reading', () => {
  const plan = planChat(dialog({ unreadCount: 400, topMessageId: 500, readInboxMaxId: 100 }), { perChat: 50 });
  assert.equal(plan.cursor, 100);
  assert.equal(plan.unread, 400);
  assert.equal(plan.requested, 50);
  assert.equal(plan.backlogBehind, 350);
});

test('planChat never asks for more than the remaining unread', () => {
  const plan = planChat(dialog({ unreadCount: 3, topMessageId: 103, readInboxMaxId: 100 }), { perChat: 50 });
  assert.equal(plan.requested, 3);
  assert.equal(plan.backlogBehind, 0);
});