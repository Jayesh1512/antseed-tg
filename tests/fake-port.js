// A fake TelegramPort: same interface, no network.
//
// The point is not to mock for its own sake. It is to prove the read/draft logic —
// which ordering wins, when a cursor advances, what happens to a reply whose parent is
// outside the window — without a session or a phone number.

export const SELF = { id: '42', username: 'hermes_bot', firstName: 'Hermes' };

const base = 1790000000;

function msg(id, from, text, extra = {}) {
  return {
    id,
    date: base + id * 60,
    text,
    from,
    ...extra,
  };
}

/**
 * A single group with one of everything: a reply to us, a mention, a question, a
 * thread we are in, a reply whose parent fell outside the window, and four messages of
 * noise that must end up in the digest rather than in the candidates.
 */
export function fixtureChat() {
  const ravi = { id: '900', firstName: 'Ravi' };
  const priya = { id: '901', firstName: 'Priya', username: 'priya' };
  const sam = { id: '902', firstName: 'Sam' };

  return {
    chatId: '-1001',
    title: 'MCP Builders',
    type: 'supergroup',
    messages: [
      msg(100, ravi, 'starting a new topic', { threadId: 101 }),
      msg(101, { id: '42', firstName: 'Hermes' }, 'noted, tracking in this thread', { out: true, threadId: 101 }),
      msg(102, ravi, 'thanks — can you take the deck?', { replyToId: 101 }),
      msg(103, priya, 'hey @hermes_bot are you around', {}),
      msg(104, sam, 'does anyone have the invite link?', {}),
      msg(105, sam, 'gm', {}),
      msg(106, priya, '👍', {}),
      msg(107, sam, 'lol', {}),
      msg(108, ravi, 'same', {}),
      msg(109, ravi, 'anyone looked at the schema?', { threadId: 101 }),
      msg(110, priya, 'ping', { replyToId: 500 }),
    ],
    parents: {
      // 500 is outside the window: resolving it is how the service learns it is ours.
      500: { id: 500, date: base, text: 'my earlier message', from: { id: '42', firstName: 'Hermes' }, out: true },
    },
  };
}

export function fakeDialogs() {
  return [
    {
      chatId: '-1001',
      title: 'MCP Builders',
      type: 'supergroup',
      unreadCount: 11,
      unreadMentions: 1,
      readInboxMaxId: 99,
      topMessageId: 110,
      hasDraft: false,
      muted: false,
    },
    {
      chatId: '-1002',
      title: 'Quiet Group',
      type: 'supergroup',
      unreadCount: 0,
      unreadMentions: 0,
      readInboxMaxId: 700,
      topMessageId: 700,
      hasDraft: false,
      draftText: null,
      muted: true,
    },
  ];
}

/**
 * @param {{chat?: ReturnType<typeof fixtureChat>, dialogs?: object[]}} [opts]
 */
export function makeFakePort(opts = {}) {
  const chat = opts.chat ?? fixtureChat();
  const dialogs = opts.dialogs ?? fakeDialogs();
  const store = new Map([[chat.chatId, chat.messages]]);
  const drafts = new Map();

  const calls = {
    readHistory: [],
    saveDraft: [],
    clearDraft: [],
    getHistory: [],
    getMessages: [],
    listDialogs: 0,
  };

  const port = {
    async self() {
      return SELF;
    },

    async resolveChat(query) {
      const found = dialogs.find((d) => String(d.chatId) === String(query) || d.title === query);
      if (found) return { chatId: found.chatId, title: found.title, type: found.type };
      if (String(query).startsWith('@')) {
        return { chatId: chat.chatId, title: chat.title, type: chat.type, username: String(query).slice(1) };
      }
      throw new Error(`unknown chat ${query}`);
    },

    async listDialogs() {
      calls.listDialogs += 1;
      return dialogs.map((d) => ({ ...d }));
    },

    async getHistory({ chat: chatId, minId = 0, maxId = 0, limit = 50 }) {
      calls.getHistory.push({ chat: chatId, minId, maxId, limit });
      const rows = (store.get(String(chatId)) ?? [])
        .filter((m) => m.id > (minId ?? 0) && (maxId ? m.id < maxId : true))
        .sort((a, b) => b.id - a.id);
      return rows.slice(0, limit).map((m) => ({ ...m }));
    },

    async getThread({ chat: chatId, threadId, limit = 40 }) {
      const rows = (store.get(String(chatId)) ?? [])
        .filter((m) => m.threadId === threadId)
        .sort((a, b) => b.id - a.id);
      return rows.slice(0, limit).map((m) => ({ ...m }));
    },

    async getMessages({ ids }) {
      calls.getMessages.push([...ids]);
      return ids.map((id) => chat.parents?.[id]).filter(Boolean).map((m) => ({ ...m }));
    },

    async readHistory({ chat: chatId, maxId }) {
      calls.readHistory.push({ chat: chatId, maxId });
      const d = dialogs.find((x) => String(x.chatId) === String(chatId));
      if (d) {
        d.readInboxMaxId = Math.max(d.readInboxMaxId, maxId);
        d.unreadCount = Math.max(0, d.topMessageId - d.readInboxMaxId);
      }
    },

    async saveDraft({ chat: chatId, text, replyToMessageId, threadId }) {
      calls.saveDraft.push({ chat: chatId, text, replyToMessageId, threadId });
      drafts.set(String(chatId), { chatId, text, replyToId: replyToMessageId, threadId });
      const d = dialogs.find((x) => String(x.chatId) === String(chatId));
      if (d) {
        d.hasDraft = Boolean(text);
        d.draftText = text || null;
        d.draftReplyToId = replyToMessageId ?? null;
      }
    },

    async clearDraft({ chat: chatId }) {
      calls.clearDraft.push({ chat: chatId });
      drafts.delete(String(chatId));
      const d = dialogs.find((x) => String(x.chatId) === String(chatId));
      if (d) {
        d.hasDraft = false;
        d.draftText = null;
        d.draftReplyToId = null;
      }
    },

    async listDrafts() {
      return [...drafts.values()].map((d) => ({
        chatId: d.chatId,
        title: dialogs.find((x) => String(x.chatId) === String(d.chatId))?.title,
        text: d.text,
        replyToId: d.replyToId,
        threadId: d.threadId,
      }));
    },

    async listTopics() {
      return [{ threadId: 101, title: 'Schema' }];
    },

    async close() {},
  };

  return { port, calls, dialogs, chat, drafts };
}