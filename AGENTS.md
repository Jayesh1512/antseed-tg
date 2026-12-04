# AGENTS.md

Rules for any agent working in **this** repository. Read this before editing.

The Lego rules live in `lego/AGENTS.md` and `lego/spec/` — they are normative and
vendored. **This file is the delta**: what a consumer of that contract must do on top of
it, and where this repo deliberately differs. If the two ever disagree about how a module
behaves, `lego/spec/` wins and this file is wrong.

---

## 0. Orient in 60 seconds

This repo is **an application that consumes the Lego contract**, not the contract itself.

```
lego/                  VENDORED, read-only. A copy of Jayesh1512/lego @ 065d8d3.
  spec/                normative: CONTRACT, MANIFEST, CONVENTIONS
  tools/               lego_conform.py, lego_new.py, lego_inspect.py, lego_types.py
packages/tg-reader/    our real implementation. Pure logic + one teleproto adapter.
mcp/                   the MCP server that exposes that logic as 9 tools
cli/                   login, whoami, smoke, draft-test
modules/               lego modules in this repo. Currently implementation-free.
tests/                 node:test suites for packages/ + mcp/
docs/                  TOOL-CONTRACT.md and CONVENTIONS.delta.md
```

Read, in this order, before your first edit:

1. `lego/spec/CONTRACT.md` — the wire protocol (you must obey it inside any module)
2. `lego/spec/CONVENTIONS.md` — folders, naming, tests, versioning, pinning
3. `lego/AGENTS.md` — the rules that govern module and validator code
4. `docs/CONVENTIONS.delta.md` — where this repo deviates, and why
5. `docs/TOOL-CONTRACT.md` — the MCP surface
6. `README.md` — how to run and test it

---

## 1. `lego/` is read-only

Vendored at commit `065d8d3`, byte-identical to upstream. A local edit to the validator
would make every "it conforms" claim in this repo unverifiable, and upgrading would mean
re-applying the patch forever.

- **Never** edit, format, or "tidy" anything under `lego/`.
- To upgrade: re-copy the upstream tree, then run `npm run conform` and the suite. If a
  conformance result changes, that is a contract change — a discussion, not a fix.
- `diff -rq lego <upstream>` must be empty. If it isn't, you have a bug, not a patch.

## 2. Where code goes

| You are adding | It goes | Not |
|---|---|---|
| Telegram/TL logic, pure | `packages/tg-reader/src/` | inside a module |
| Anything that imports `teleproto` | `packages/tg-reader/src/teleproto-adapter.js` | anywhere else |
| An MCP tool | `mcp/tools.js` (+ a test in `tests/tool-contract.test.js`) | `mcp/server.js` |
| A CLI entrypoint | `cli/` | `packages/` |
| A lego module | `modules/<name>-module/`, scaffolded | hand-copied |
| Rules, decisions | `docs/` and this file | commit messages only |

**One adapter rule.** `teleproto-adapter.js` is the only file allowed to import
`teleproto`. Everything above it talks to the `TelegramPort` interface in
`packages/tg-reader/src/ports.js`, which is why the logic is testable without a session,
a phone number or a network. Breaking this seam is the single most expensive mistake
available here — it converts 75 offline tests into manual Telegram testing.

## 3. Scaffold modules, never copy them

```bash
python3 lego/tools/lego_new.py modules/<name>-module \
  --id antseed.<name> --title "<Title>" --description "<One or two sentences.>" --lang node
```

`lego_new.py` runs the validator on what it wrote, so a new module starts green. Then:

- Edit only `src/service.js`, inside `// ---- do the work here ----`.
- Change `schemas/*.json` first, then regenerate `src/wire.js` with
  `lego/tools/lego_types.py`. **Never hand-edit `src/wire.js`.**
- Declare `kindConsumes`/`kindProduces` tokens and `effects`. A module that consumes and
  produces nothing cannot be wired into anything, which is a module that should not exist.
- A module dir needs `"type": "commonjs"` and the `package.json`/`.npmrc`/lockfile trio,
  because the repo root is ESM. Without it Node parses the template's `require()` as ESM
  and the module stops producing an envelope — this already happened once.

## 4. Rules that have already cost a day here

1. **stdout is the wire (MCP) or the response (module).** teleproto writes a banner to
   stdout on import. Any entrypoint whose stdout is a protocol channel must
   `import '@antseed/tg-reader/stdout-guard'` **before** anything that pulls teleproto in.
   ESM evaluates imports in order; that ordering is the mechanism, not a style choice.
2. **Never `process.exit()` in a module.** Use `process.exitCode`; `exit()` truncates
   piped stdout under load.
3. **`exit 1` + envelope is a handled error; no envelope is a crash.** Never conflate.
4. **Message ids are per-peer.** Use the peer-scoped fetch (`channels.GetMessages`) for
   channels and supergroups. The peerless call resolves ids against the account-wide space
   and will happily return a different conversation.
5. **`readHistory(maxId)` marks everything at or below `maxId` read.** Only advance a read
   marker when the window actually covered the range — otherwise it silently swallows
   unread messages the user never saw.
6. **Pin exactly.** No `^`, `~`, `>=`, `*`, `latest`, `workspace:`, `file:`, or git/URL
   specs in any manifest or `package.json` in this repo.
7. **Nothing sends.** There is no send path and there must never be one. A tool whose
   name looks like a send fails `tests/tool-contract.test.js`.
8. **Never state a verification you did not run.** Say "not verified, needs a live
   account" rather than implying a read was checked.

## 5. Working agreement

Follow `lego/AGENTS.md` §9.1–§9.7. Restated for this repo:

1. **Announce your file set before editing.** If another agent is in a file you need,
   coordinate — do not both edit it and hope.
2. **Single-writer files:** `README.md`, `docs/TOOL-CONTRACT.md`, this file,
   `packages/tg-reader/src/service.js`, `mcp/tools.js`. Append at the end of the relevant
   block; do not restructure to insert. **Prefer a new file to editing a shared one.**
3. **Commit messages go through a file, never a shell string.** Backticks in an inline
   `-m` are command substitution: the quoted word is executed and vanishes.
   ```bash
   # wrong — the shell eats anything in backticks
   git commit -m "fix: `npm run login` now works"
   # right — write the message with the write_file tool, then:
   git commit -F /tmp/msg.txt
   ```
4. **One concern per commit.** "Add adapter" and "fix unrelated typo" are separate.
5. **Never reformat or reorder code you were not asked to change.**
6. **Hotspot protocol:** if your change collides with a sibling, say so in the commit
   message and handoff: `hotspot: <path> — <what shifted>`.
7. **Never revert another agent's work to make yours pass.** Say it broke yours.

## 6. Definition of done

All of these must pass, and the output is what you report:

```bash
npm test                                  # offline; no session, no network
node tests/mcp-smoke.mjs                  # MCP handshake, 9 tools, typed auth error
npm run conform                           # lego validator over modules/
node mcp/server.js --self-check
python3 lego/tools/lego_inspect.py modules --brief
diff -rq lego <upstream copy>             # must be empty
```

Task-specific additions:

- **New tool** → a `tests/tool-contract.test.js` case (name, description length, required
  args defined, `additionalProperties: false`), and the tool listed in
  `docs/TOOL-CONTRACT.md`.
- **New module or schema change** → regenerate `src/wire.js` in the same commit, then
  `npm run conform`.
- **New adapter call** → a fake-port test in `tests/` first. If it cannot be tested
  without the network, say so explicitly in the handoff.
- **Anything touching read markers or drafts** → a regression test naming the damage it
  prevents.

## 7. Forbidden

- Editing anything under `lego/`.
- A second file importing `teleproto`.
- Hand-editing `src/wire.js`, `dist/`, or `node_modules/`.
- Adding a dependency without an exact version.
- Adding any send capability.
- Logging a session string, login code, 2FA password, or message body.
- Committing `.session`, `.env`, or any credential.
- Claiming a test, a conformance run, or a live check you did not execute.

## 8. Handoff

When you finish, state plainly:

- what changed and why;
- what you verified, with the actual command output;
- what you did **not** do or could not verify, and what the next agent must not assume;
- any hotspot collision.

Never claim verification you did not run.
