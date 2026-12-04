# antseed-tg

A Telegram **read + draft** toolkit that exposes itself as an MCP server.

It reads the unread messages in your groups, hands an agent the ones that are worth
answering, and writes the agent's reply into Telegram **as an unsent draft**, threaded
to the message it answers. You open Telegram, read the draft, edit it, and press send.

It never sends. There is no send path in the code, and a test fails if one is added.

## Why a user session and not a bot

Both capabilities this needs are users-only in MTProto (layer 225, per Telegram's own
method docs):

- `messages.getHistory` — "Only users can use this method". A bot cannot read a group's
  traffic unless it is an admin with privacy mode off.
- `messages.saveDraft` — "Only users can use this method". A bot has no client, so a
  draft saved by a bot would appear nowhere.

A user session has none of those limits. The cost is that the session string *is* the
account: it cannot be rotated like a token, and it must never be committed or pasted
into a chat.

## Layout

```
lego/                  VENDORED, unmodified — read-only. AGENTS.md + spec/ are normative.
packages/tg-reader/    the implementation: pure logic behind a TelegramPort seam
  src/limits.js        every cap in one place
  src/ports.js         the seam: no network above it
  src/normalize.js     raw TL shapes -> the shape a model can use
  src/candidates.js    which unread messages are worth answering + the digest of the rest
  src/unread.js        cursor semantics and chat ranking
  src/chat-lookup.js   name -> exactly one chat, or refuse
  src/drafts.js        draft validation and the one-draft-per-chat rule
  src/app-profile.js   which Telegram application we present as (tdl | custom)
  src/stdout-guard.js  keeps library chatter off the protocol channel
  src/service.js       the only code that decides when to write
  src/teleproto-adapter.js   the only file that imports teleproto
mcp/                   MCP server over stdio (9 tools, docs/TOOL-CONTRACT.md)
cli/                   login, whoami, smoke, draft-test
modules/               lego modules: antseed.tg_commands, antseed.tg_reply_target
tests/                 node:test suites for packages/, mcp/ and modules/
docs/                  TOOL-CONTRACT.md, CONVENTIONS.delta.md
AGENTS.md              rules for agents working here — read before editing
```

Nothing in `lego/` is patched (`diff -rq` against upstream is empty). The contract is a
dependency you upgrade by re-copying: a local edit to the validator would make every
"it conforms" claim unverifiable. `AGENTS.md` states the rules; `docs/CONVENTIONS.delta.md`
records exactly where this repo's layout differs from lego's and why.

## Install

```bash
npm install
```

## Log in (once)

```bash
npm run login             # phone, code, 2FA if set -> ./.session (0600)
```

No credentials to fill in first: MTProto always needs an api_id/api_hash, but the
default `tdl` profile supplies a published pair (iyear/tdl v0.20.4), the same one
`kanban-workflow` uses, so nothing is typed. What that means in practice:

- Telegram attributes these sessions to **tdl's application**, not to yours. If that
  app id is throttled or blocked upstream, everything using it breaks at once.
- It is an application identity, not an account credential — public by design. The
  session file is the secret.
- To own the identity: `TG_APP_PROFILE=custom` plus your own pair from
  https://my.telegram.org/apps. `TELEGRAM_API_ID` / `TELEGRAM_API_HASH` are accepted as
  aliases, so one .env serves both repos.

Check who you are and what is unread, writing nothing:

```bash
npm run whoami
npm run smoke             # read-only: advance_read:false, no drafts written
```

## Test it locally

Four steps, cheapest and safest first. Steps 1 needs nothing from Telegram.

**1. Prove the toolkit without credentials**

```bash
npm install
npm test                     # logic, contract, stdout guard, and both modules' behaviour
node tests/mcp-smoke.mjs     # spawns the server, handshakes, lists tools
node mcp/server.js --self-check
```

Expected: every test green, `toolsListed: 9`, and a typed `NOT_AUTHORISED` when it tries
to call Telegram with no session. If any of that fails, stop — the problem is the code,
not the account.

**2. Credentials**

Create an app at https://my.telegram.org/apps, then:

```bash
cp .env.example .env         # fill TG_API_ID and TG_API_HASH
npm run login                # phone, code, 2FA if set -> ./.session (0600)
```

Every `npm run …` script loads `.env` (`--env-file-if-exists`), so no exports needed.

**3. Read only**

```bash
npm run whoami               # who the session is, which chats are unread
npm run smoke                # unread plan, dry run: nothing marked read, no drafts
npm run smoke -- @somegroup  # one chat
```

`smoke` passes `advance_read: false`, so it cannot clear a badge. This is where you
confirm the adapter's field mapping is actually right — message ids, senders, reply
targets, thread ids.

**4. First write, somewhere harmless**

```bash
npm run draft-test           # drafts into Saved Messages
npm run draft-test -- --inspect
npm run draft-test -- --clear
```

Saved Messages is a chat with yourself: the draft shows up in your app, reaches nobody,
and deleting it costs nothing. Once that works, point it at a throwaway group before
any real one — `tg_unread` with `advance_read: true` clears unread badges on the
account, and `tg_save_draft` replaces whatever draft is already in that chat.

Then wire it into Hermes (below) and drive it from an agent instead of the CLI.

## Wire it into Hermes

```bash
hermes mcp add antseed-tg --command node --args /Users/jys/Documents/antseed-tg/mcp/server.js
```

**The env is the trap.** Hermes hands MCP subprocesses a filtered environment (`PATH`,
`HOME`, `LANG`, `TMPDIR`, `XDG_*`), so variables exported in your shell are invisible to
the server. Pass them explicitly or every call answers `NOT_AUTHORISED`:

```yaml
mcp_servers:
  antseed-tg:
    command: node
    args: ["/Users/jys/Documents/antseed-tg/mcp/server.js"]
    env:
      TG_API_ID: "12345678"
      TG_API_HASH: "0123456789abcdef0123456789abcdef"
      TG_SESSION_FILE: "/Users/jys/Documents/antseed-tg/.session"
    enabled: true
```

Then `hermes mcp test antseed-tg` and `hermes mcp list`. Tools appear as
`mcp_antseed_tg_tg_unread` and friends. No hot reload: a new session or a gateway
restart is required before they show up.

## The tools

Nine, documented in [docs/TOOL-CONTRACT.md](docs/TOOL-CONTRACT.md):

```
tg_list_chats   -> where the unread is
tg_unread       -> the unread slice, ranked, plus a digest of what was not surfaced
tg_context      -> the chosen message and what came after it (the duplicate check)
tg_history      -> older messages, on request
tg_thread       -> one forum topic
tg_ack          -> advance the read marker without reading
tg_save_draft   -> write the threaded, unsent draft
tg_list_drafts  -> what is already waiting for a human
tg_clear_draft  -> remove a draft
```

`tg_unread` advances Telegram's read marker by default, so chats the agent has triaged
stop showing as unread on your phone. `advance_read: false` is a dry run.

## Caps, and why they are caps

| Cap | Value |
|---|---|
| messages per read | 60 |
| chars per unread pass per chat | 8000 |
| chars per message | 2000 |
| chars per tool call | 40000 |
| draft text | 4096 |

A quiet group costs a few hundred tokens. A busy one is bounded before the model asks
for anything, and escalation is explicit (`tg_context`, `tg_history`) rather than a
larger default window. The measured worst case for a long-form announcement in these
groups was ~2,000 chars ≈ 500 tokens.

## Test and verify

```bash
npm test                      # normalize, candidates, unread, drafts, service, tool contract
node tests/mcp-smoke.mjs      # spawns the server, handshakes, lists tools, asserts the auth error
node mcp/server.js --self-check
npm run conform               # lego validator over modules/
```

No test needs a session, a phone number or the network.

## Adding a lego module

Only relevant if a piece of this moves behind the lego contract. Scaffold, do not copy:

```bash
python3 lego/tools/lego_new.py modules/<name>-module \
  --id antseed.<name> --title "<Title>" --description "<One or two sentences.>" --lang node
```

Rules that have already cost someone a day: never edit `src/wire.js` (regenerate it with
`lego/tools/lego_types.py`), never write logs to stdout, never `process.exit()`, and pin
exact versions — no `^`, no `~`.

## Status

Verified now:

- All unit and contract tests pass.
- MCP handshake verified against a spawned server: 9 tools listed, clean JSON-RPC,
  stdout carries nothing but protocol, stderr is JSON Lines.
- Without credentials the server still starts, lists tools, and returns a typed
  `NOT_AUTHORISED` instead of crashing.

Not verified yet, because it needs a real account:

- The teleproto adapter's live behaviour (`listDialogs`, `getHistory`, `readHistory`,
  `saveDraft`) has not been exercised against Telegram. The field mapping is defensive —
  peer ids, `fromId`, `replyTo.replyToMsgId`, `replyToTopId`, `draft` flags — but expect
  one round of fixes on first login.
- `readHistory` clearing unread badges on the account is intended; confirm it on a
  throwaway chat before pointing this at real groups.

Not built, deliberately:

- Sending. Out of scope, permanently.
- The two lego modules (`antseed.tg_commands`, `antseed.tg_reply_target`) are implemented
  and behaviour-tested, but nothing in the MCP path calls them yet. They are the same two
  decisions expressed behind the contract, ready to be wired by a composer:
  `tg_commands` renders a slash-command reply from a snapshot the caller supplies, and
  `tg_reply_target` picks the message a reply must land on with a reason attached. Until a
  composer exists, `packages/tg-reader/src/candidates.js` and `service.js` are what
  actually run.