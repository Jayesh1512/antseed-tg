// Unread planning.
//
// The cursor is Telegram's own read position (dialog.read_inbox_max_id). This server
// is the first reader of these chats, so the account's unread state *is* the correct
// "what Hermes has not seen yet" marker — there is no second watermark to drift out
// of sync with it.
//
// Which means: advancing the cursor is a real, visible act on the user's account, and
// only `service.unread()` does it, only after a window was actually processed, and
// only when the caller asked for it.

/**
 * Everything at or below this id has been read.
 * @param {import('./ports.js').DialogRow} dialog
 */
export function cursorOf(dialog) {
  return Number(dialog?.readInboxMaxId ?? 0) || 0;
}

/** @param {import('./ports.js').DialogRow} dialog */
export function hasUnread(dialog) {
  if (!dialog) return false;
  if (Number(dialog.unreadCount ?? 0) > 0) return true;
  return Number(dialog.topMessageId ?? 0) > cursorOf(dialog);
}

function unreadEstimate(dialog) {
  const counted = Number(dialog.unreadCount ?? 0);
  if (counted > 0) return counted;
  const span = Number(dialog.topMessageId ?? 0) - cursorOf(dialog);
  return span > 0 ? span : 0;
}

/**
 * Busiest-first, mentions before volume. Muted chats still appear: a muted group can
 * still be a chat someone asked a question in, and the caller can filter on `muted`.
 * @param {import('./ports.js').DialogRow[]} dialogs
 * @param {{unreadOnly?: boolean, includeMuted?: boolean, limit?: number}} [opts]
 */
export function rankDialogs(dialogs, opts = {}) {
  const { unreadOnly = true, includeMuted = true, limit = 50 } = opts;
  const filtered = (dialogs ?? []).filter((d) => {
    if (!d) return false;
    if (unreadOnly && !hasUnread(d)) return false;
    if (!includeMuted && d.muted) return false;
    return true;
  });

  filtered.sort((a, b) => {
    const m = Number(b.unreadMentions ?? 0) - Number(a.unreadMentions ?? 0);
    if (m !== 0) return m;
    const u = unreadEstimate(b) - unreadEstimate(a);
    if (u !== 0) return u;
    return Number(b.topMessageId ?? 0) - Number(a.topMessageId ?? 0);
  });

  return filtered.slice(0, limit);
}

/**
 * The per-chat plan handed to the read step, and returned to the model so it can see
 * what it did not read.
 * @param {import('./ports.js').DialogRow} dialog
 * @param {{perChat?: number}} [opts]
 */
export function planChat(dialog, opts = {}) {
  const perChat = Number(opts.perChat ?? 50) || 50;
  const cursor = cursorOf(dialog);
  const estimate = unreadEstimate(dialog);
  return {
    chatId: String(dialog.chatId),
    title: dialog.title ?? String(dialog.chatId),
    type: dialog.type ?? 'chat',
    cursor,
    topMessageId: Number(dialog.topMessageId ?? 0) || 0,
    unread: estimate,
    unreadMentions: Number(dialog.unreadMentions ?? 0) || 0,
    hasDraft: Boolean(dialog.hasDraft),
    muted: Boolean(dialog.muted),
    requested: Math.min(perChat, estimate || perChat),
    backlogBehind: Math.max(0, estimate - perChat),
  };
}