// The tool contract, in one file.
//
// These descriptions are the model's only instructions for using the toolkit, so they
// carry the rules that a schema cannot: read unread first, escalate only when the
// window failed to answer the question, and never imply that anything was sent.

const CHAT_HELP =
  'Chat address: an @username, or the numeric id returned by tg_list_chats (e.g. "-1003701057366").';

export const TOOLS = [
  {
    name: 'tg_list_chats',
    title: 'List Telegram chats',
    description: [
      'List dialogs with their unread state, so you can choose where to spend attention.',
      'Returns chat keys, unread counts, mention counts, the read cursor and whether a draft already exists.',
      CHAT_HELP,
      'Cheap: call this first when you do not know where the unread messages are.',
    ].join(' '),
    inputSchema: {
      type: 'object',
      properties: {
        limit: { type: 'integer', minimum: 1, maximum: 200, default: 50, description: 'How many dialogs to return.' },
        unread_only: {
          type: 'boolean',
          default: false,
          description: 'When true, return only chats with unread messages, busiest and most-mentioned first.',
        },
      },
      additionalProperties: false,
    },
    handler: (svc, args) => svc.listChats({ limit: args.limit, unreadOnly: args.unread_only }),
  },

  {
    name: 'tg_unread',
    title: 'Read unread messages',
    description: [
      'Read the unread slice of one chat, or of every chat with unread messages, and return only the messages worth acting on.',
      'Messages are ranked: replies to you, then @mentions, then threads you are part of, then questions. Everything else collapses into one digest line so you can see it was not ignored.',
      'This is the cheap first pass. Do NOT ask for large windows here — if the returned window does not tell you what to say, escalate with tg_context for the specific message_id you chose.',
      'ADVANCES THE READ MARKER by default: the messages read become read on the account, because this server is the first reader of these chats. Pass advance_read=false when you only want to look.',
      'SAFETY: if the backlog is bigger than the window, the marker is NOT advanced and the result carries readNotAdvanced — readHistory would otherwise mark messages read that you never saw. Raise `pages` to catch up instead.',
    ].join(' '),
    inputSchema: {
      type: 'object',
      properties: {
        chat: { type: 'string', description: `${CHAT_HELP} Omit to sweep every chat with unread messages.` },
        per_chat: {
          type: 'integer',
          minimum: 1,
          maximum: 60,
          default: 50,
          description: 'Maximum unread messages to read per chat. Higher is not better: 50 covers a quiet day, and the digest line covers the rest.',
        },
        advance_read: {
          type: 'boolean',
          default: true,
          description: 'Mark what was read as read on the account. Set false for a dry run that changes nothing.',
        },
        pages: {
          type: 'integer',
          minimum: 1,
          maximum: 5,
          default: 1,
          description: 'How many windows to walk backwards. 1 is the newest slice; raise it to cover a backlog without leaving the chat unread.',
        },
      },
      additionalProperties: false,
    },
    handler: (svc, args) => svc.unread({ chat: args.chat, perChat: args.per_chat, advanceRead: args.advance_read }),
  },

  {
    name: 'tg_context',
    title: 'Context around one message',
    description: [
      'Return the window around a single message: what was said before it, and — importantly — what was said after it, so you can tell whether someone already answered.',
      'Use this after tg_unread, for the one message you intend to reply to. Defaults to 15 before and 8 after; raise `before` only when the target clearly refers to earlier discussion.',
      'Read-only: nothing is marked as read and no draft is written.',
    ].join(' '),
    inputSchema: {
      type: 'object',
      properties: {
        chat: { type: 'string', description: CHAT_HELP },
        message_id: { type: 'integer', minimum: 1, description: 'The id of the message you are considering replying to.' },
        before: { type: 'integer', minimum: 0, maximum: 60, default: 15, description: 'Messages of context before the target.' },
        after: { type: 'integer', minimum: 0, maximum: 60, default: 8, description: 'Messages after the target — this is your duplicate check.' },
      },
      required: ['chat', 'message_id'],
      additionalProperties: false,
    },
    handler: (svc, args) => svc.context({ chat: args.chat, messageId: args.message_id, before: args.before, after: args.after }),
  },

  {
    name: 'tg_history',
    title: 'Older messages',
    description: [
      'Page backwards through a chat, older than a given message id. Use when the unread window plus tg_context still is not enough.',
      'Returns the oldest id it served in `olderThan`, so pass that back as before_message_id to continue. Stop when the topic has drifted — old context stops helping.',
      'Read-only.',
    ].join(' '),
    inputSchema: {
      type: 'object',
      properties: {
        chat: { type: 'string', description: CHAT_HELP },
        before_message_id: { type: 'integer', minimum: 1, description: 'Return messages older than this id. Omit for the newest messages.' },
        limit: { type: 'integer', minimum: 1, maximum: 60, default: 30, description: 'How many messages to return.' },
      },
      required: ['chat'],
      additionalProperties: false,
    },
    handler: (svc, args) => svc.history({ chat: args.chat, beforeMessageId: args.before_message_id, limit: args.limit }),
  },

  {
    name: 'tg_thread',
    title: 'Forum topic thread',
    description: [
      'Read one thread/topic of a forum-style group in full, when a message you are answering lives inside a topic.',
      'Read-only.',
    ].join(' '),
    inputSchema: {
      type: 'object',
      properties: {
        chat: { type: 'string', description: CHAT_HELP },
        thread_id: { type: 'integer', minimum: 1, description: 'The topic / thread id, as seen in threadId on a message.' },
        limit: { type: 'integer', minimum: 1, maximum: 60, default: 40 },
      },
      required: ['chat', 'thread_id'],
      additionalProperties: false,
    },
    handler: (svc, args) => svc.thread({ chat: args.chat, threadId: args.thread_id, limit: args.limit }),
  },

  {
    name: 'tg_ack',
    title: 'Mark a chat as handled',
    description: [
      'Advance the read marker without reading, for messages you have decided need no reply.',
      'Use it when the digest shows activity you are deliberately leaving alone, so the next pass does not re-read it.',
    ].join(' '),
    inputSchema: {
      type: 'object',
      properties: {
        chat: { type: 'string', description: CHAT_HELP },
        through_message_id: { type: 'integer', minimum: 1, description: 'Mark everything at or below this id as read.' },
      },
      required: ['chat', 'through_message_id'],
      additionalProperties: false,
    },
    handler: (svc, args) => svc.ack({ chat: args.chat, throughMessageId: args.through_message_id }),
  },

  {
    name: 'tg_save_draft',
    title: 'Save a reply draft',
    description: [
      'Write the drafted reply into the chat as an unsent draft, threaded to the message it answers.',
      'NOTHING IS SENT. The draft appears in the human\'s Telegram app, where they edit and send it. Never tell the user a message was sent.',
      'Always pass reply_to_message_id (the message_id you chose in tg_unread or tg_context) so the reply lands on the right message. Without it the draft is a floating message the human has to place themselves.',
      'Telegram keeps one draft per chat, so saving here replaces any existing draft. `replacesExisting: true` in the result means you overwrote one — say so.',
    ].join(' '),
    inputSchema: {
      type: 'object',
      properties: {
        chat: { type: 'string', description: CHAT_HELP },
        text: { type: 'string', minLength: 1, maxLength: 4096, description: 'The draft body. Plain text; keep it shorter than the message it answers unless the answer needs detail.' },
        reply_to_message_id: { type: 'integer', minimum: 1, description: 'The message id this draft replies to. Strongly recommended.' },
      },
      required: ['chat', 'text'],
      additionalProperties: false,
    },
    handler: (svc, args) => svc.saveDraft({ chat: args.chat, replyToMessageId: args.reply_to_message_id, text: args.text }),
  },

  {
    name: 'tg_list_drafts',
    title: 'List existing drafts',
    description: [
      'Every draft currently sitting in the account, with chat, length and a preview.',
      'Check this before drafting so you know whether the human already has something in progress in that chat.',
    ].join(' '),
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    handler: (svc) => svc.listDrafts(),
  },

  {
    name: 'tg_clear_draft',
    title: 'Clear a draft',
    description: [
      'Delete the draft in one chat. Use when a draft became wrong — the thread moved, or someone already answered.',
      'This removes text the human may have been editing, so only clear a draft you wrote.',
    ].join(' '),
    inputSchema: {
      type: 'object',
      properties: { chat: { type: 'string', description: CHAT_HELP } },
      required: ['chat'],
      additionalProperties: false,
    },
    handler: (svc, args) => svc.clearDraft({ chat: args.chat }),
  },
];

export const TOOL_NAMES = TOOLS.map((t) => t.name);

/** The shape MCP wants for tools/list: no handler, no title-as-JSON-Schema noise. */
export function toolDescriptors() {
  return TOOLS.map(({ name, title, description, inputSchema }) => ({
    name,
    title,
    description,
    inputSchema,
  }));
}