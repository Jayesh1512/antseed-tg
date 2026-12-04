// The teleproto adapter: the only file in this repo that talks to Telegram.
//
// Written against teleproto 1.236.0 (the maintained GramJS fork; GramJS itself is
// archived). Nothing above this layer imports it, which is why all the logic is
// testable without a session.
//
// Reality check: this file cannot be exercised without api_id/api_hash and a logged-in
// session. Everything it returns is normalised into the plain shapes in ports.js first,
// so a bug here surfaces as a wrong field rather than as a wrong shape.

import { TelegramClient, Api, sessions } from 'teleproto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { resolveApplication } from './app-profile.js';
import { matchDialogsByTitle } from './chat-lookup.js';

const { StringSession } = sessions;

function classOf(obj) {
  return obj?.className ?? obj?.constructor?.NAME ?? obj?.constructor?.name ?? '';
}

/** PeerUser/PeerChannel/PeerChat -> { type, id } */
export function peerIdentity(peer) {
  if (!peer) return null;
  if (peer.channelId != null) return { type: 'channel', id: String(peer.channelId) };
  if (peer.chatId != null) return { type: 'chat', id: String(peer.chatId) };
  if (peer.userId != null) return { type: 'user', id: String(peer.userId) };
  return null;
}

/** The marked id every Telegram client (and this toolkit) uses to address a chat. */
export function markedId(peer) {
  const p = peerIdentity(peer);
  if (!p) return null;
  if (p.type === 'channel') return `-100${p.id}`;
  if (p.type === 'chat') return `-${p.id}`;
  return p.id;
}

function kindOf(chatEntity) {
  const name = classOf(chatEntity);
  if (name.includes('Channel')) return chatEntity?.megagroup ? 'supergroup' : 'channel';
  if (name.includes('Chat')) return 'chat';
  return 'chat';
}

function indexEntities(result) {
  const users = new Map();
  const chats = new Map();
  for (const u of result?.users ?? []) users.set(String(u.id), u);
  for (const c of result?.chats ?? []) chats.set(String(c.id), c);
  return { users, chats };
}

function fromAuthor(msg, { users, chats }) {
  const id = peerIdentity(msg?.fromId)?.id ?? peerIdentity(msg?.peerId)?.id ?? null;
  if (!id) return { id: null, firstName: 'unknown' };
  const user = users.get(String(id));
  if (user) {
    return {
      id: String(user.id),
      firstName: user.firstName || user.username || String(user.id),
      ...(user.username ? { username: user.username } : {}),
      isBot: Boolean(user.bot),
    };
  }
  const chat = chats.get(String(id));
  if (chat) return { id: String(chat.id), firstName: chat.title || String(chat.id) };
  return { id, firstName: String(id) };
}

function mediaKind(msg) {
  const m = classOf(msg?.media);
  if (!m) return undefined;
  return m.replace(/^MessageMedia/, '').toLowerCase() || 'media';
}

function toRawMessage(msg, entities) {
  const text =
    typeof msg?.message === 'string' && msg.message
      ? msg.message
      : typeof msg?.text === 'string'
        ? msg.text
        : '';
  return {
    id: Number(msg?.id ?? 0),
    date: Number(msg?.date ?? 0),
    text,
    from: fromAuthor(msg, entities),
    replyToId: msg?.replyTo?.replyToMsgId ? Number(msg.replyTo.replyToMsgId) : undefined,
    threadId: msg?.replyTo?.replyToTopId ? Number(msg.replyTo.replyToTopId) : undefined,
    mediaKind: mediaKind(msg),
    out: Boolean(msg?.out),
  };
}

function toRawMessages(result) {
  const entities = indexEntities(result);
  const list = [];
  for (const m of result?.messages ?? []) {
    // Some responses interleave MessageService / MessageEmpty stubs.
    if (!m || m.id == null || classOf(m) !== 'Message') continue;
    list.push(toRawMessage(m, entities));
  }
  return list;
}

export function loadConfig(env = process.env) {
  const app = resolveApplication(env);
  let session = String(env.TG_SESSION ?? '').trim();
  // Must default to the same path `npm run login` writes, or a fresh login is invisible
  // to every other entrypoint — the first-run bug this line exists to prevent.
  const sessionFile = env.TG_SESSION_FILE
    ? String(env.TG_SESSION_FILE)
    : resolve(process.cwd(), '.session');
  if (!session && sessionFile) {
    try {
      session = readFileSync(sessionFile, 'utf8').trim();
    } catch {
      session = '';
    }
  }
  return {
    apiId: app.apiId,
    apiHash: app.apiHash,
    profile: app.profile,
    profileSource: app.source,
    publishedCredentials: app.published,
    warning: app.warning,
    session,
    sessionFile,
  };
}

/**
 * Creates a connected port. Call `close()` when done — every entrypoint that uses this
 * is short-lived except the MCP server, which holds one for its lifetime.
 */
export async function createTeleprotoPort({ config = loadConfig(), log = () => {} } = {}) {
  log('application profile', {
    profile: config.profile,
    apiId: config.apiId,
    published: config.publishedCredentials,
    source: config.profileSource,
  });
  if (config.warning) log(config.warning);

  if (!config.session) {
    // Deterministic and instant: an empty session has no auth key, so connecting would
    // only cost a handshake to learn the same thing.
    throw new Error('no session yet — run `npm run login` first (api credentials identify the app; the session is the account)');
  }

  const client = new TelegramClient(new StringSession(config.session), config.apiId, config.apiHash, {
    connectionRetries: 3,
  });
  await client.connect();

  if (!(await client.isUserAuthorized())) {
    throw new Error('session is not authorised — run `npm run login` first');
  }

  const cache = new Map(); // query -> { inputPeer, chatId, title, type, username }

  async function resolveChat(query) {
    const key = String(query);
    if (cache.has(key)) {
      const hit = cache.get(key);
      return { chatId: hit.chatId, title: hit.title, type: hit.type, ...(hit.username ? { username: hit.username } : {}) };
    }

    // A safe target for the first end-to-end test: Saved Messages is a chat with
    // yourself, so a draft there is visible in the app and reaches nobody.
    if (/^(me|self|saved|saved messages)$/i.test(key)) {
      const me = await client.getMe();
      const rec = {
        inputPeer: new Api.InputPeerSelf(),
        chatId: String(me.id),
        title: 'Saved Messages',
        type: 'user',
      };
      cache.set(key, rec);
      cache.set(rec.chatId, rec);
      return { chatId: rec.chatId, title: rec.title, type: rec.type };
    }

    let entity = null;
    let rec = null;

    const handle = key.startsWith('@') ? key.slice(1) : /^[a-zA-Z][\w\d_]{2,}$/.test(key) ? key : null;

    if (handle) {
      const res = await client.invoke(new Api.contacts.ResolveUsername({ username: handle }));
      const peer = res?.peer ?? null;
      const chatEntity = (res?.chats ?? [])[0] ?? null;
      const userEntity = (res?.users ?? [])[0] ?? null;
      entity = chatEntity ?? userEntity ?? (peer ? await client.getInputEntity(peer) : null);
      if (!entity) throw new Error(`could not resolve @${handle}`);
      rec = {
        inputPeer: await client.getInputEntity(entity),
        chatId: markedId(peer) ?? markedId(entity),
        title: chatEntity?.title ?? userEntity?.firstName ?? handle,
        type: chatEntity ? kindOf(chatEntity) : 'user',
        username: chatEntity?.username ?? userEntity?.username ?? handle,
      };
    } else if (!Number.isFinite(Number(key))) {
      // Title lookup: you name a group, not its id. Ambiguous matches are refused
      // rather than guessed — drafting into the wrong group is the failure this toolkit
      // exists to prevent.
      const dialogs = await port.listDialogs({ limit: 200 });
      const match = matchDialogsByTitle(dialogs, key);
      const numeric = Number(match.chatId);
      entity = await client.getInputEntity(numeric);
      const full = await client.getEntity(numeric).catch(() => null);
      rec = {
        inputPeer: entity,
        chatId: match.chatId,
        title: match.title,
        type: full ? kindOf(full) : match.type ?? 'chat',
        username: match.username ?? undefined,
      };
    } else {
      const numeric = Number(key);
      if (!Number.isFinite(numeric)) throw new Error(`chat must be an @username, a title, or a numeric id, got ${key}`);
      entity = await client.getInputEntity(numeric);
      const full = await client.getEntity(numeric).catch(() => null);
      rec = {
        inputPeer: entity,
        chatId: String(numeric),
        title: full?.title ?? full?.firstName ?? String(numeric),
        type: full ? kindOf(full) : 'chat',
        username: full?.username ?? undefined,
      };
    }

    cache.set(key, rec);
    cache.set(rec.chatId, rec);
    return { chatId: rec.chatId, title: rec.title, type: rec.type, ...(rec.username ? { username: rec.username } : {}) };
  }

  function peerRec(query) {
    const rec = cache.get(String(query));
    if (!rec) throw new Error(`chat ${query} is not resolved yet — call resolveChat first`);
    return rec;
  }

  const port = {
    async self() {
      const me = await client.getMe();
      return { id: String(me.id), username: me.username, firstName: me.firstName ?? 'me' };
    },

    resolveChat,

    async listDialogs({ limit = 100 } = {}) {
      const res = await client.invoke(
        new Api.messages.GetDialogs({
          offsetPeer: new Api.InputPeerEmpty(),
          offsetDate: 0,
          offsetId: 0,
          limit,
          hash: 0,
        }),
      );
      const entities = indexEntities(res);
      return (res.dialogs ?? [])
        .filter((d) => d.peer)
        .map((d) => {
          const id = markedId(d.peer);
          const chatEntity = entities.chats.get(peerIdentity(d.peer)?.id) ?? null;
          const userEntity = entities.users.get(peerIdentity(d.peer)?.id) ?? null;
          const muteUntil = Number(d.notifySettings?.muteUntil ?? 0);
          return {
            chatId: id,
            title: chatEntity?.title ?? userEntity?.firstName ?? id,
            type: chatEntity ? kindOf(chatEntity) : 'user',
            username: chatEntity?.username ?? userEntity?.username ?? undefined,
            unreadCount: Number(d.unreadCount ?? 0),
            unreadMentions: Number(d.unreadMentionsCount ?? 0),
            readInboxMaxId: Number(d.readInboxMaxId ?? 0),
            topMessageId: Number(d.topMessage ?? 0),
            hasDraft: Boolean(d.draft),
            // The dialog carries the draft itself, and it is the authoritative copy:
            // messages.getAllDrafts does not return every dialog's draft, which is how
            // hasDraft:true and an empty draft list can both be true at once.
            draftText: d.draft ? String(d.draft.message ?? '') : null,
            draftReplyToId: d.draft?.replyTo?.replyToMsgId ? Number(d.draft.replyTo.replyToMsgId) : null,
            muted: muteUntil > Math.floor(Date.now() / 1000),
          };
        });
    },

    async getHistory({ chat, minId = 0, maxId = 0, offsetId = 0, limit = 50 }) {
      const rec = peerRec(chat);
      const res = await client.invoke(
        new Api.messages.GetHistory({
          peer: rec.inputPeer,
          offsetId,
          offsetDate: 0,
          addOffset: 0,
          limit,
          maxId,
          minId,
          hash: 0,
        }),
      );
      return toRawMessages(res);
    },

    async getThread({ chat, threadId, limit = 40 }) {
      const rec = peerRec(chat);
      const res = await client.invoke(
        new Api.messages.GetReplies({
          peer: rec.inputPeer,
          msgId: threadId,
          offsetId: 0,
          offsetDate: 0,
          addOffset: 0,
          limit,
          maxId: 0,
          minId: 0,
          hash: 0,
        }),
      );
      return toRawMessages(res);
    },

    async getMessages({ chat, ids = [] }) {
      if (!ids.length) return [];
      const rec = peerRec(chat);
      // Message ids are per-peer. `messages.GetMessages` with bare InputMessageID resolves
      // them against the account's global space and happily returns a *different* message
      // that happens to share the id — which is how a reply parent gets attached to the
      // wrong conversation. Channels and supergroups must use the channel-scoped call.
      const isChannel = rec.inputPeer?.channelId != null || rec.inputPeer?.accessHash != null;
      const request = isChannel
        ? new Api.channels.GetMessages({ channel: rec.inputPeer, id: ids.map((id) => new Api.InputMessageID({ id })) })
        : new Api.messages.GetMessages({ id: ids.map((id) => new Api.InputMessageID({ id })) });
      const res = await client.invoke(request);
      const entities = indexEntities(res);
      return (res.messages ?? [])
        .filter((m) => m && m.id != null && classOf(m) === 'Message')
        .map((m) => toRawMessage(m, entities));
    },

    async readHistory({ chat, maxId }) {
      const rec = peerRec(chat);
      await client.invoke(new Api.messages.ReadHistory({ peer: rec.inputPeer, maxId }));
    },

    async saveDraft({ chat, replyToMessageId, text }) {
      const rec = peerRec(chat);
      await client.invoke(
        new Api.messages.SaveDraft({
          peer: rec.inputPeer,
          message: text,
          noWebpage: true,
          ...(replyToMessageId
            ? { replyTo: new Api.InputReplyToMessage({ replyToMsgId: replyToMessageId }) }
            : {}),
        }),
      );
    },

    async clearDraft({ chat }) {
      const rec = peerRec(chat);
      await client.invoke(new Api.messages.SaveDraft({ peer: rec.inputPeer, message: '' }));
    },

    async listDrafts() {
      const res = await client.invoke(new Api.messages.GetAllDrafts());
      const entities = indexEntities(res);
      const out = [];
      for (const upd of res?.updates ?? []) {
        const d = upd?.draft;
        const id = markedId(upd?.peer ?? d?.peer);
        if (!d || !id) continue;
        const chatEntity = entities.chats.get(peerIdentity(upd?.peer)?.id) ?? null;
        out.push({
          chatId: id,
          title: chatEntity?.title ?? id,
          text: String(d.message ?? ''),
          replyToId: d.replyTo?.replyToMsgId ? Number(d.replyTo.replyToMsgId) : undefined,
          threadId: d.replyTo?.replyToTopId ? Number(d.replyTo.replyToTopId) : undefined,
        });
      }
      return out;
    },

    async listTopics({ chat }) {
      const rec = peerRec(chat);
      try {
        const res = await client.invoke(
          new Api.messages.GetForumTopics({
            channel: rec.inputPeer,
            limit: 50,
            offsetDate: 0,
            offsetId: 0,
            offsetTopic: 0,
          }),
        );
        return (res.topics ?? [])
          .filter((t) => t.id != null)
          .map((t) => ({ threadId: Number(t.id), title: String(t.title ?? t.id) }));
      } catch (e) {
        log('forum topics unavailable', { chat, error: String(e.message ?? e) });
        return [];
      }
    },

    async close() {
      await client.disconnect();
    },
  };

  return port;
}