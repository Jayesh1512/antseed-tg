// The service: the only place that decides *when* something is written to Telegram.
//
// Reads are free of side effects. Two operations mutate the account:
//   - unread({advanceRead:true}) calls readHistory, so the chats Hermes has triaged go
//     unread-free on the user's own phone. That is the intended behaviour: this server
//     is the first reader.
//   - saveDraft/clearDraft write the draft.
// Nothing here sends a message. There is no code path to send one, and there will not
// be one.

import { LIMITS, clampInt, charCost, fitToCharCap } from './limits.js';
import { normalizeMessages } from './normalize.js';
import { buildCandidates } from './candidates.js';
import { rankDialogs, planChat, hasUnread } from './unread.js';
import { buildDraftRequest } from './drafts.js';

const BY_ID = (a, b) => a.messageId - b.messageId;

export class TgService {
  /**
   * @param {{port: import('./ports.js').TelegramPort, limits?: object}} deps
   */
  constructor({ port, limits = {} }) {
    if (!port) throw new TypeError('TgService requires a port');
    this.port = port;
    this.limits = { ...LIMITS, ...limits };
    this._self = null;
  }

  async self() {
    if (!this._self) this._self = await this.port.self();
    return this._self;
  }

  /** Own message ids and thread ids, needed to recognise "this is a reply to me". */
  async _contextFor(chat, messages) {
    const me = await this.self();
    const inWindow = new Set(messages.map((m) => m.messageId));
    const myThreadIds = new Set(
      messages.filter((m) => m.isOut && m.threadId).map((m) => m.threadId),
    );
    const selfMessageIds = new Set(messages.filter((m) => m.isOut).map((m) => m.messageId));

    const unresolved = [
      ...new Set(
        messages
          .filter((m) => m.replyToId && !inWindow.has(m.replyToId))
          .map((m) => m.replyToId),
      ),
    ].slice(0, 40);

    if (unresolved.length) {
      const parents = await this.port.getMessages({ chat, ids: unresolved });
      for (const p of parents ?? []) {
        if (String(p?.from?.id ?? '') === String(me.id)) selfMessageIds.add(Number(p.id));
      }
    }

    return { username: me.username, selfMessageIds, myThreadIds };
  }

  async listChats({ limit = 50, unreadOnly = false, includeMuted = true } = {}) {
    const dialogs = await this.port.listDialogs({ limit: clampInt(limit, 1, 200, 50) });
    const rows = unreadOnly
      ? rankDialogs(dialogs, { unreadOnly: true, includeMuted, limit })
      : (dialogs ?? []).slice(0, clampInt(limit, 1, 200, 50));
    return {
      chats: rows.map((d) => ({
        chat: d.chatId,
        title: d.title,
        type: d.type,
        ...(d.username ? { username: d.username } : {}),
        unread: Number(d.unreadCount ?? 0) || 0,
        unreadMentions: Number(d.unreadMentions ?? 0) || 0,
        topMessageId: Number(d.topMessageId ?? 0) || 0,
        readInboxMaxId: Number(d.readInboxMaxId ?? 0) || 0,
        unreadForHermes: hasUnread(d),
        hasDraft: Boolean(d.hasDraft),
        muted: Boolean(d.muted),
      })),
      count: rows.length,
    };
  }

  /**
   * The unread pass. Reads the unread slice of each chat, ranks what matters, and
   * (when asked) advances the read position through what it actually read.
   *
   * @param {{chat?: string, perChat?: number, advanceRead?: boolean, includeMuted?: boolean, budgetChars?: number}} opts
   */
  async unread(opts = {}) {
    const perChat = clampInt(opts.perChat, 1, this.limits.maxMessagesPerCall, this.limits.unreadPerChat);
    const advanceRead = opts.advanceRead !== false;
    const pages = clampInt(opts.pages, 1, 5, 1);
    const budget = clampInt(opts.budgetChars, 2000, this.limits.turnBudgetChars, this.limits.turnBudgetChars);

    let plans;
    if (opts.chat) {
      const dialog = await this._dialogFor(opts.chat);
      plans = [planChat(dialog, { perChat })];
    } else {
      const dialogs = await this.port.listDialogs({ limit: 200 });
      plans = rankDialogs(dialogs, {
        unreadOnly: true,
        includeMuted: opts.includeMuted !== false,
        limit: 50,
      }).map((d) => planChat(d, { perChat }));
    }

    if (!plans.length) {
      return { chats: [], totals: { chats: 0, messagesRead: 0, candidates: 0 }, budget: { remainingChars: budget } };
    }

    const slice = Math.max(2000, Math.floor(budget / plans.length));
    const out = [];

    for (const plan of plans) {
      // Read the unread range newest-first, then walk backwards until the cursor is
      // reached or `pages` runs out. `complete` means every message between the read
      // marker and the newest message was actually seen — the only state in which
      // advancing the marker is safe.
      const collected = new Map();
      let complete = false;
      let pagesRead = 0;
      let olderThan = null;

      for (let page = 0; page < pages; page += 1) {
        const request = olderThan == null
          ? { chat: plan.chatId, minId: plan.cursor, limit: perChat }
          : { chat: plan.chatId, maxId: olderThan, limit: perChat };
        pagesRead += 1;

        const batch = normalizeMessages(await this.port.getHistory(request), {
          messageCharCap: this.limits.messageCharCap,
        })
          .filter((m) => m.messageId > plan.cursor)
          .filter((m) => !collected.has(m.messageId));

        for (const m of batch) collected.set(m.messageId, m);

        // Fewer rows than asked for means the range is exhausted at the cursor.
        if (batch.length < perChat) {
          complete = true;
          break;
        }
        const lowest = batch.reduce((acc, m) => Math.min(acc, m.messageId), Infinity);
        if (!Number.isFinite(lowest) || lowest <= plan.cursor + 1) {
          complete = true;
          break;
        }
        olderThan = lowest;
      }

      const messages = [...collected.values()].sort((a, b) => a.messageId - b.messageId);
      const ctx = await this._contextFor(plan.chatId, messages);
      const ranked = buildCandidates(messages, ctx, {
        charCap: Math.min(slice, this.limits.unreadCharCap),
        digestSamples: this.limits.digestSamples,
      });

      let readAdvancedTo = null;
      let readNotAdvanced = null;
      if (advanceRead && messages.length) {
        if (complete) {
          const highest = messages[messages.length - 1].messageId;
          await this.port.readHistory({ chat: plan.chatId, maxId: highest });
          readAdvancedTo = highest;
        } else {
          // Deliberate refusal. readHistory(maxId) marks *everything* at or below that id
          // read, so advancing after reading only the newest slice would silently swallow
          // the older messages that were never seen — data loss with a clean-looking
          // result. The chat stays unread until a pass that covers all of it.
          readNotAdvanced = 'backlog-exceeds-window';
        }
      }

      out.push({
        chat: plan.chatId,
        title: plan.title,
        unread: plan.unread,
        hasDraft: plan.hasDraft,
        muted: plan.muted,
        backlogBehind: plan.backlogBehind,
        pagesRead,
        // The dialog's unread count includes service messages (joins, pins) that are not
        // messages; the difference is expected, not lost content.
        countGap: Math.max(0, plan.unread - messages.length),
        messagesRead: messages.length,
        candidates: ranked.candidates,
        droppedByCharCap: ranked.droppedByCharCap,
        digest: ranked.digest,
        readAdvancedTo,
        ...(readNotAdvanced ? { readNotAdvanced } : {}),
      });
    }

    const spent = out.reduce(
      (acc, c) => acc + c.candidates.reduce((s, m) => s + charCost(m.text) + 160, 0),
      0,
    );

    return {
      chats: out,
      totals: {
        chats: out.length,
        messagesRead: out.reduce((s, c) => s + c.messagesRead, 0),
        candidates: out.reduce((s, c) => s + c.candidates.length, 0),
      },
      budget: { charsReturned: spent, remainingChars: Math.max(0, budget - spent) },
    };
  }

  async context({ chat, messageId, before, after } = {}) {
    const anchor = clampInt(messageId, 1, Number.MAX_SAFE_INTEGER, 0);
    if (!anchor) throw new TypeError('message_id is required');
    const beforeN = clampInt(before, 0, this.limits.contextMax, this.limits.contextBefore);
    const afterN = clampInt(after, 0, this.limits.contextMax, this.limits.contextAfter);

    // Two bounded reads around the anchor, not one wide read:
    //   earlier -> the anchor and the N messages before it
    //   later   -> the N messages immediately after it (the duplicate check)
    // getHistory returns newest-first, so the `maxId` bound on the second call is what
    // keeps "after" meaning "the nearest after" rather than "the newest in the chat".
    const [earlier, later] = await Promise.all([
      this.port.getHistory({ chat, maxId: anchor + 1, limit: beforeN + 1 }),
      this.port.getHistory({ chat, minId: anchor - 1, maxId: anchor + afterN + 1, limit: afterN + 1 }),
    ]);

    const merged = new Map();
    for (const raw of [...(earlier ?? []), ...(later ?? [])]) {
      if (raw && Number(raw.id) > 0) merged.set(Number(raw.id), raw);
    }
    const messages = normalizeMessages([...merged.values()]).sort(BY_ID);
    const target = messages.find((m) => m.messageId === anchor) ?? null;
    const { kept } = fitToCharCap(messages, this.limits.unreadCharCap, (m) => charCost(m.text) + 160);

    return {
      chat,
      target,
      targetFound: Boolean(target),
      window: kept,
      counts: { before: messages.filter((m) => m.messageId < anchor).length, after: messages.filter((m) => m.messageId > anchor).length },
      ...(target ? { draftHint: this._draftHint(target) } : {}),
    };
  }

  _draftHint(target) {
    return target.isOut
      ? 'this message is ours; a draft here would be a follow-up, not a reply to someone else'
      : 'draft a reply with reply_to_message_id = target.messageId so it lands on this message';
  }

  async history({ chat, beforeMessageId, limit } = {}) {
    const n = clampInt(limit, 1, this.limits.maxMessagesPerCall, 30);
    const maxId = beforeMessageId ? clampInt(beforeMessageId, 1, Number.MAX_SAFE_INTEGER, undefined) : undefined;
    const raw = await this.port.getHistory({ chat, maxId, limit: n });
    const messages = normalizeMessages(raw, { messageCharCap: this.limits.messageCharCap });
    const { kept } = fitToCharCap(messages, this.limits.unreadCharCap, (m) => charCost(m.text) + 160);
    const oldest = kept.length ? kept[kept.length - 1].messageId : null;
    return {
      chat,
      messages: kept,
      olderThan: oldest,
      hasMore: (messages?.length ?? 0) >= n,
    };
  }

  async thread({ chat, threadId, limit } = {}) {
    const id = clampInt(threadId, 1, Number.MAX_SAFE_INTEGER, 0);
    if (!id) throw new TypeError('thread_id is required');
    const n = clampInt(limit, 1, this.limits.maxMessagesPerCall, this.limits.threadLimit);
    const raw = await this.port.getThread({ chat, threadId: id, limit: n });
    const messages = normalizeMessages(raw, { messageCharCap: this.limits.messageCharCap });
    const { kept } = fitToCharCap(messages, this.limits.unreadCharCap, (m) => charCost(m.text) + 160);
    return { chat, threadId: id, messages: kept, hasMore: (messages?.length ?? 0) >= n };
  }

  /** Advance the read marker without reading — "I have dealt with this chat". */
  async ack({ chat, throughMessageId } = {}) {
    const maxId = clampInt(throughMessageId, 1, Number.MAX_SAFE_INTEGER, 0);
    if (!maxId) throw new TypeError('through_message_id is required');
    await this.port.readHistory({ chat, maxId });
    return { chat, readAdvancedTo: maxId };
  }

  async saveDraft({ chat, replyToMessageId, text } = {}) {
    const dialog = await this._dialogFor(chat);
    const existing = (dialog.draftText ?? '').trim();
    const request = buildDraftRequest({
      chatId: dialog.chatId,
      text,
      replyToMessageId,
      hasExistingDraft: dialog.hasDraft,
    });
    await this.port.saveDraft({
      chat: dialog.chatId,
      text: request.text,
      ...(request.replyToMessageId ? { replyToMessageId: request.replyToMessageId } : {}),
    });
    return {
      saved: true,
      chat: dialog.chatId,
      title: dialog.title,
      chars: request.text.length,
      threaded: request.threaded,
      replacesExisting: request.replacesExisting,
      // Never destroy text silently: quote what was there so a human can restore it.
      ...(existing ? { replacedPreview: existing.slice(0, 200) } : {}),
      sent: false,
      note: 'draft only — nothing was sent; it is waiting in the Telegram app for a human to send it',
    };
  }

  async listDrafts() {
    // Two sources, because neither is complete on its own: getAllDrafts misses dialogs
    // that still carry a draft, and the dialog list only covers loaded dialogs.
    const [listed, dialogs] = await Promise.all([
      this.port.listDrafts(),
      this.port.listDialogs({ limit: 200 }),
    ]);

    const byChat = new Map();
    // The dialog's own copy wins when it has text: it is the same object the user's
    // client renders. getAllDrafts fills the gaps, not the other way round.
    for (const d of dialogs ?? []) {
      const text = String(d.draftText ?? '');
      if (!d.hasDraft && !text) continue;
      byChat.set(String(d.chatId), {
        chat: String(d.chatId),
        title: d.title,
        text,
        ...(d.draftReplyToId ? { replyToId: Number(d.draftReplyToId) } : {}),
        source: 'dialog',
      });
    }
    for (const d of listed ?? []) {
      const key = String(d.chatId);
      const prev = byChat.get(key);
      if (prev && prev.text) continue; // do not replace real text with a thinner copy
      byChat.set(key, {
        chat: key,
        title: d.title ?? prev?.title,
        text: String(d.text ?? ''),
        ...(d.replyToId ? { replyToId: Number(d.replyToId) } : {}),
        ...(d.threadId ? { threadId: Number(d.threadId) } : {}),
        source: 'getAllDrafts',
      });
    }

    const drafts = [...byChat.values()].filter((d) => d.text.trim().length > 0);
    // Zero-length drafts are slots, not drafts: Telegram keeps one in every dialog you
    // have sent in, and listing them buries the real ones (14 of 16 on a live account).
    return {
      drafts: drafts.map((d) => ({
        chat: d.chat,
        title: d.title,
        chars: charCost(d.text),
        ...(d.replyToId ? { replyToId: d.replyToId } : {}),
        ...(d.threadId ? { threadId: d.threadId } : {}),
        preview: d.text.slice(0, 160),
        source: d.source,
      })),
      count: drafts.length,
    };
  }

  async clearDraft({ chat } = {}) {
    const dialog = await this._dialogFor(chat);
    await this.port.clearDraft({ chat: dialog.chatId });
    return { chat: dialog.chatId, cleared: true };
  }

  async _dialogFor(chat) {
    if (!chat) throw new TypeError('chat is required');
    const ref = await this.port.resolveChat(String(chat));
    const dialogs = await this.port.listDialogs({ limit: 200 });
    const found = (dialogs ?? []).find((d) => String(d.chatId) === String(ref.chatId));
    return {
      chatId: ref.chatId,
      title: found?.title ?? ref.title ?? ref.chatId,
      type: found?.type ?? ref.type ?? 'chat',
      readInboxMaxId: found?.readInboxMaxId ?? 0,
      topMessageId: found?.topMessageId ?? 0,
      unreadCount: found?.unreadCount ?? 0,
      unreadMentions: found?.unreadMentions ?? 0,
      hasDraft: found?.hasDraft ?? false,
      draftText: found?.draftText ?? null,
      draftReplyToId: found?.draftReplyToId ?? null,
      muted: found?.muted ?? false,
    };
  }
}