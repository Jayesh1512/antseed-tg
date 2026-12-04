// The one seam between pure logic and the network.
//
// Everything above this file is testable without a session, a phone number or a
// server, because it talks to this interface instead of to Telegram. The adapter is
// the only file allowed to import teleproto.
//
// Two rules the adapter must honour, and that the tests enforce on the fake:
//   1. A *read* never mutates Telegram state. Only `readHistory` and the draft
//      methods do, and they are called explicitly, never as a side effect.
//   2. Aids (access hashes) never leave the adapter. Callers address chats by
//      @username or numeric id; the adapter resolves and caches.

/**
 * @typedef {Object} ChatRef
 * @property {string} chatId       Marked peer id as a string, e.g. "-1003701057366".
 * @property {string} title
 * @property {string} type         "chat" | "channel" | "supergroup" | "user"
 * @property {string} [username]
 */

/**
 * @typedef {Object} DialogRow
 * @property {string} chatId
 * @property {string} title
 * @property {string} type
 * @property {string} [username]
 * @property {number} unreadCount
 * @property {number} unreadMentions
 * @property {number} readInboxMaxId   The cursor: everything at or below is read.
 * @property {number} topMessageId
 * @property {boolean} hasDraft
 * @property {string|null} [draftText]      The unsent draft in that dialog, if any.
 * @property {number|null} [draftReplyToId] What that draft replies to.
 * @property {boolean} muted
 */

/**
 * @typedef {Object} RawMessage
 * @property {number} id
 * @property {number} date             Unix seconds.
 * @property {string} text
 * @property {{id:string, firstName:string, username?:string, isBot?:boolean}} from
 * @property {number} [replyToId]
 * @property {number} [threadId]
 * @property {string} [mediaKind]
 * @property {boolean} [out]           True when we sent it.
 */

/**
 * @typedef {Object} DraftRow
 * @property {string} chatId
 * @property {string} [title]
 * @property {string} text
 * @property {number} [replyToId]
 * @property {number} [threadId]
 */

/**
 * @typedef {Object} TopicRow
 * @property {number} threadId
 * @property {string} title
 * @property {number} [topMessageId]
 */

/**
 * The port. Nine methods, all async, all returning plain objects.
 *
 * @typedef {Object} TelegramPort
 * @property {() => Promise<{id:string, username?:string, firstName:string}>} self
 * @property {(query: string) => Promise<ChatRef>} resolveChat
 * @property {(opts?: {limit?: number}) => Promise<DialogRow[]>} listDialogs
 * @property {(opts: {chat: string, minId?: number, maxId?: number, offsetId?: number, limit: number}) => Promise<RawMessage[]>} getHistory
 * @property {(opts: {chat: string, threadId: number, limit: number}) => Promise<RawMessage[]>} getThread
 * @property {(opts: {chat: string, ids: number[]}) => Promise<RawMessage[]>} getMessages
 * @property {(opts: {chat: string, maxId: number}) => Promise<void>} readHistory
 * @property {(opts: {chat: string, replyToMessageId?: number, threadId?: number, text: string}) => Promise<void>} saveDraft
 * @property {(opts: {chat: string}) => Promise<void>} clearDraft
 * @property {() => Promise<DraftRow[]>} listDrafts
 * @property {(opts: {chat: string}) => Promise<TopicRow[]>} listTopics
 * @property {() => Promise<void>} close
 */

export const PORT_METHODS = Object.freeze([
  'self',
  'resolveChat',
  'listDialogs',
  'getHistory',
  'getThread',
  'getMessages',
  'readHistory',
  'saveDraft',
  'clearDraft',
  'listDrafts',
  'listTopics',
  'close',
]);

/** Throws when an object does not implement the port. Tests use it on the fake. */
export function assertPort(port, label = 'port') {
  const missing = PORT_METHODS.filter((m) => typeof port?.[m] !== 'function');
  if (missing.length) {
    throw new TypeError(`${label} does not implement TelegramPort: missing ${missing.join(', ')}`);
  }
  return port;
}