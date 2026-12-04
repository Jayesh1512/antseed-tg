# Tool contract

Nine tools. Two of them write; seven read. **None of them can send a message** — there
is no send path in the code, and `tests/tool-contract.test.js` fails if a tool whose
name looks like a send is ever added.

## The read model

The cursor is Telegram's own read position (`dialog.read_inbox_max_id`). This server is
the first reader of these chats, so the account's unread state *is* the record of what
Hermes has not seen. Reading a window and then calling `readHistory` advances it, which
clears the badge on the user's own phone — that is intended, not a side effect to avoid.

`tg_unread({advance_read: false})` does the same read and writes nothing. Use it to look
without committing.

## Tools

| Tool | Arguments | Returns | Writes |
|---|---|---|---|
| `tg_list_chats` | `limit` 1-200, `unread_only` | chats with unread, mention counts, cursor, `hasDraft`, muted | no |
| `tg_unread` | `chat?`, `per_chat` 1-60 (50), `advance_read` (true) | per chat: ranked `candidates` with `why`, `digest`, `messagesRead`, `readAdvancedTo`, `backlogBehind` | read marker when `advance_read` |
| `tg_context` | `chat`, `message_id`, `before` 0-60 (15), `after` 0-60 (8) | `target`, `window` (ascending), `counts`, `draftHint` | no |
| `tg_history` | `chat`, `before_message_id?`, `limit` 1-60 (30) | older `messages`, `olderThan` for the next page | no |
| `tg_thread` | `chat`, `thread_id`, `limit` 1-60 (40) | one forum topic's messages | no |
| `tg_ack` | `chat`, `through_message_id` | `readAdvancedTo` | read marker |
| `tg_save_draft` | `chat`, `text` 1-4096, `reply_to_message_id?` | `saved`, `threaded`, `replacesExisting`, `sent: false` | draft |
| `tg_list_drafts` | – | every draft: chat, chars, `replyToId`, preview | no |
| `tg_clear_draft` | `chat` | `cleared` | deletes a draft |

`chat` is an `@username` or the numeric id from `tg_list_chats` (e.g. `-1003701057366`).

## Candidate ranking

`tg_unread` returns candidates only; everything else becomes one digest line so the
model can see nothing was hidden.

| Priority | `why` | Meaning |
|---|---|---|
| 1 | `reply_to_me` | replies to a message this account sent — including when the parent is outside the window and has to be fetched |
| 2 | `mention` | contains `@<username>` |
| 3 | `thread_member` | inside a thread this account has posted in |
| 4 | `question` | ends in `?`, or opens with an interrogative |

Newest first within a priority band.

## Caps

| Cap | Value | Why |
|---|---|---|
| messages per read | 60 | one tool call cannot become a 400-message sweep |
| chars per unread pass, per chat | 8000 | ~2k tokens worst case |
| chars per message | 2000 | one long announcement must not eat the window |
| chars per tool call | 40000 | returned as `budget` so spend is visible |
| draft text | 4096 | Telegram's own ceiling |

## Errors

| Code | When | What the model should do |
|---|---|---|
| `NOT_AUTHORISED` | no `TG_API_ID`/`TG_API_HASH`, or the session is not logged in | stop and tell the human to run `npm run login` |
| `BAD_ARGUMENTS` | missing `chat`, non-integer `message_id`, unknown chat | fix the call, do not retry blindly |
| `DRAFT_INVALID` | empty text, text over 4096, non-integer reply id | rewrite the draft; `problems[]` says which rule failed |
| `UNKNOWN_TOOL` | typo in the tool name | use `tools/list` |
| `UPSTREAM_ERROR` | Telegram refused or the network failed | one retry at most, then report it |

## Draft semantics

- The draft lands in the account's own Telegram app, threaded to `reply_to_message_id`,
  unsent. A human edits it and presses send.
- Telegram keeps **one draft per dialog**. Saving over an existing draft sets
  `replacesExisting: true`; the model is expected to say so rather than quietly discard
  someone's half-written message.
- `tg_save_draft` returns `sent: false` and a note saying so. No tool reports a send.