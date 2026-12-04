import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TgService } from '../packages/tg-reader/src/service.js';
import { makeFakePort } from './fake-port.js';

function svc() {
  const fake = makeFakePort();
  return { service: new TgService({ port: fake.port }), fake };
}

function bigChat({ from = 101, to = 500 } = {}) {
  const messages = [];
  for (let id = from; id <= to; id += 1) {
    messages.push({
      id,
      date: 1790000000 + id,
      text: `message ${id}`,
      from: { id: '900', firstName: 'Ravi' },
    });
  }
  return {
    chatId: '-1001',
    title: 'Busy Group',
    type: 'supergroup',
    messages,
  };
}

function bigDialogs({ from = 101, to = 500 } = {}) {
  return [
    {
      chatId: '-1001',
      title: 'Busy Group',
      type: 'supergroup',
      unreadCount: to - from + 1,
      unreadMentions: 0,
      readInboxMaxId: from - 1,
      topMessageId: to,
      hasDraft: false,
      draftText: null,
      muted: false,
    },
  ];
}

test('a backlog bigger than the window is NOT marked read', async () => {
  // The bug this prevents: getHistory returns the newest slice, then readHistory(maxId)
  // would mark the whole range read — silently swallowing the older messages.
  const fake = makeFakePort({ chat: bigChat({ from: 101, to: 500 }), dialogs: bigDialogs({ from: 101, to: 500 }) });
  const service = new TgService({ port: fake.port });
  const { chats } = await service.unread({ chat: '-1001', perChat: 50, pages: 1 });
  assert.equal(fake.calls.readHistory.length, 0, 'must not advance past unread messages');
  assert.equal(chats[0].readAdvancedTo, null);
  assert.equal(chats[0].readNotAdvanced, 'backlog-exceeds-window');
  assert.equal(chats[0].messagesRead, 50);
  assert.equal(chats[0].backlogBehind, 350);
});

test('paging far enough advances the marker, and reads the whole range', async () => {
  const fake = makeFakePort({ chat: bigChat({ from: 101, to: 300 }), dialogs: bigDialogs({ from: 101, to: 300 }) });
  const service = new TgService({ port: fake.port });
  const { chats } = await service.unread({ chat: '-1001', perChat: 60, pages: 4 });
  assert.equal(chats[0].messagesRead, 200);
  assert.equal(chats[0].pagesRead, 4);
  assert.equal(chats[0].readAdvancedTo, 300);
  assert.deepEqual(fake.calls.readHistory, [{ chat: '-1001', maxId: 300 }]);
});

test('a window that covers everything still advances, as before', async () => {
  const { service, fake } = svc();
  const { chats } = await service.unread({ chat: '-1001', perChat: 50 });
  assert.equal(chats[0].readAdvancedTo, 110);
  assert.equal(chats[0].readNotAdvanced, undefined);
  assert.deepEqual(fake.calls.readHistory, [{ chat: '-1001', maxId: 110 }]);
});

test('the unread-count difference is reported, not hidden', async () => {
  // Dialogs count service messages (joins, pins) as unread; messages do not.
  const { service } = svc();
  const { chats } = await service.unread({ chat: '-1001', perChat: 50, advanceRead: false });
  assert.equal(chats[0].unread, 11);
  assert.equal(chats[0].messagesRead, 11);
  assert.equal(chats[0].countGap, 0);
});

test('unread() advances the read marker by default', async () => {
  const { service, fake } = svc();
  const result = await service.unread({ chat: '-1001', perChat: 20 });
  assert.equal(result.chats.length, 1);
  assert.equal(result.chats[0].readAdvancedTo, 110, 'advances through everything it read');
  assert.deepEqual(fake.calls.readHistory, [{ chat: '-1001', maxId: 110 }]);
});

test('unread() with advance_read:false touches nothing', async () => {
  const { service, fake } = svc();
  await service.unread({ chat: '-1001', perChat: 20, advanceRead: false });
  assert.equal(fake.calls.readHistory.length, 0);
  assert.equal(fake.calls.saveDraft.length, 0);
});

test('unread() returns the ranked candidates and a digest of the rest', async () => {
  const { service } = svc();
  const { chats, totals } = await service.unread({ chat: '-1001', perChat: 20, advanceRead: false });
  const chat = chats[0];
  // Newest reply-to-us first: resolving message 110's parent promotes it above 102.
  assert.deepEqual(
    chat.candidates.map((c) => c.messageId),
    [110, 102, 103, 109, 100, 104],
  );
  assert.equal(chat.digest.otherMessages, 5);
  assert.equal(totals.candidates, 6);
  assert.equal(totals.messagesRead, 11);
});

test('a reply whose parent is outside the window is resolved, not guessed', async () => {
  const { service, fake } = svc();
  const { chats } = await service.unread({ chat: '-1001', perChat: 20, advanceRead: false });
  const promoted = chats[0].candidates.find((c) => c.messageId === 110);
  assert.ok(promoted, 'message 110 should be a candidate');
  assert.equal(promoted.why, 'reply_to_me');
  assert.deepEqual(fake.calls.getMessages, [[500]], 'exactly the unresolved parent was fetched');
});

test('saveDraft threads the draft and never claims a send', async () => {
  const { service, fake } = svc();
  const out = await service.saveDraft({ chat: '-1001', replyToMessageId: 104, text: 'here is the link' });
  assert.equal(out.saved, true);
  assert.equal(out.sent, false);
  assert.equal(out.threaded, true);
  assert.equal(out.replacesExisting, false);
  assert.equal(fake.calls.saveDraft.length, 1);
  assert.deepEqual(fake.calls.saveDraft[0], {
    chat: '-1001',
    text: 'here is the link',
    replyToMessageId: 104,
    threadId: undefined,
  });
});

test('saveDraft reports that it replaced an existing draft', async () => {
  const fake = makeFakePort({
    dialogs: [{ chatId: '-1001', title: 'MCP Builders', type: 'supergroup', unreadCount: 0, unreadMentions: 0, readInboxMaxId: 110, topMessageId: 110, hasDraft: true, muted: false }],
  });
  const service = new TgService({ port: fake.port });
  const out = await service.saveDraft({ chat: '-1001', text: 'new text' });
  assert.equal(out.replacesExisting, true);
  assert.equal(fake.calls.saveDraft.length, 1);
});

test('saveDraft refuses empty text with a code the model can read', async () => {
  const { service } = svc();
  await assert.rejects(
    () => service.saveDraft({ chat: '-1001', text: '   ' }),
    (err) => err.code === 'DRAFT_INVALID' && /clears one/.test(err.message),
  );
});

test('context() returns the anchor plus the messages immediately after it', async () => {
  const { service } = svc();
  const out = await service.context({ chat: '-1001', messageId: 104, before: 2, after: 3 });
  assert.equal(out.target.messageId, 104);
  assert.equal(out.targetFound, true);
  assert.deepEqual(out.window.map((m) => m.messageId), [102, 103, 104, 105, 106, 107]);
  assert.equal(out.counts.before, 2);
  assert.equal(out.counts.after, 3);
  assert.match(out.draftHint, /reply_to_message_id/);
});

test('context() says so when the anchor is not in the window', async () => {
  const { service } = svc();
  const out = await service.context({ chat: '-1001', messageId: 9999, before: 2, after: 2 });
  assert.equal(out.targetFound, false);
  assert.equal('draftHint' in out, false);
});

test('history() pages backwards and says what to pass next', async () => {
  const { service } = svc();
  const out = await service.history({ chat: '-1001', beforeMessageId: 105, limit: 3 });
  assert.deepEqual(out.messages.map((m) => m.messageId), [104, 103, 102]);
  assert.equal(out.olderThan, 102);
  assert.equal(out.hasMore, true);
});

test('listChats(unread_only) hides chats with nothing unread', async () => {
  const { service } = svc();
  const out = await service.listChats({ unreadOnly: true });
  assert.equal(out.count, 1);
  assert.equal(out.chats[0].chat, '-1001');
  assert.equal(out.chats[0].unreadForHermes, true);
});

test('clearDraft removes the draft it wrote', async () => {
  const { service, fake } = svc();
  await service.saveDraft({ chat: '-1001', text: 'temp' });
  const out = await service.clearDraft({ chat: '-1001' });
  assert.equal(out.cleared, true);
  assert.equal(fake.calls.clearDraft.length, 1);
  const drafts = await service.listDrafts();
  assert.equal(drafts.count, 0);
});

test('listDrafts previews what is waiting for a human', async () => {
  const { service } = svc();
  await service.saveDraft({ chat: '-1001', replyToMessageId: 104, text: 'x'.repeat(300) });
  const out = await service.listDrafts();
  assert.equal(out.count, 1);
  assert.equal(out.drafts[0].chars, 300);
  assert.equal(out.drafts[0].replyToId, 104);
  assert.ok(out.drafts[0].preview.length <= 160);
});

test('a draft that only the dialog knows about is still reported', async () => {
  // Regression: getAllDrafts does not return every dialog's draft, so hasDraft:true with
  // an empty draft list was a real state on a live account. The dialog copy must win.
  const fake = makeFakePort({
    dialogs: [
      {
        chatId: '-1001',
        title: 'MCP Builders',
        type: 'supergroup',
        unreadCount: 0,
        unreadMentions: 0,
        readInboxMaxId: 110,
        topMessageId: 110,
        hasDraft: true,
        draftText: 'half-written message the human was typing',
        draftReplyToId: 104,
        muted: false,
      },
    ],
  });
  const service = new TgService({ port: fake.port });
  const out = await service.listDrafts();
  assert.equal(out.count, 1);
  assert.equal(out.drafts[0].source, 'dialog');
  assert.equal(out.drafts[0].replyToId, 104);
  assert.match(out.drafts[0].preview, /half-written/);
});

test('empty draft slots are not reported as drafts', async () => {
  // Telegram keeps a zero-length draft in dialogs you have sent in; a live account
  // showed 16 "drafts" of which 14 were empty slots.
  const fake = makeFakePort({
    dialogs: [
      { chatId: '-1001', title: 'has text', type: 'supergroup', unreadCount: 0, unreadMentions: 0, readInboxMaxId: 1, topMessageId: 1, hasDraft: true, draftText: 'real draft', draftReplyToId: null, muted: false },
      { chatId: '-1002', title: 'empty slot', type: 'supergroup', unreadCount: 0, unreadMentions: 0, readInboxMaxId: 1, topMessageId: 1, hasDraft: true, draftText: '', draftReplyToId: null, muted: false },
    ],
  });
  const service = new TgService({ port: fake.port });
  const out = await service.listDrafts();
  assert.equal(out.count, 1);
  assert.equal(out.drafts[0].chat, '-1001');
});

test('overwriting a draft quotes the text it replaced', async () => {
  const fake = makeFakePort({
    dialogs: [
      {
        chatId: '-1001',
        title: 'MCP Builders',
        type: 'supergroup',
        unreadCount: 0,
        unreadMentions: 0,
        readInboxMaxId: 110,
        topMessageId: 110,
        hasDraft: true,
        draftText: 'the old half-written reply',
        draftReplyToId: null,
        muted: false,
      },
    ],
  });
  const service = new TgService({ port: fake.port });
  const out = await service.saveDraft({ chat: '-1001', replyToMessageId: 104, text: 'new text' });
  assert.equal(out.replacesExisting, true);
  assert.equal(out.replacedPreview, 'the old half-written reply');
});