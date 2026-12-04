# antseed-tg

Telegram surface for the Antseed pipeline, built as Lego modules.

Everything here talks the Lego contract: a module is a program that reads one JSON
request on stdin and writes one JSON response on stdout. The app spawns modules; it
never imports them. That is why this repo can hold Node and Python side by side, and
why a module can be proven correct without Telegram, a network or a credential.

## What this is for

Issue [#60](https://github.com/Jayesh1512/kanban-workflow/issues/60) in two halves:

- **60a — the menu.** Typing `/` in an Antseed Telegram chat lists a fixed command set
  and each command answers from the pipeline's own files instead of "unknown command".
- **60b — the reply.** A drafted reply lands on the *right* message when the thread has
  moved on: a true reply-to, or a copy-paste block (group, time, person, their message,
  our reply) when the UI cannot target it.

The split exists because the modules are different: 60a is a pure renderer, 60b is a
resolver plus (later) a model call plus a transport.

## Layout

```
lego/                     VENDORED, unmodified — do not edit
  spec/                   the normative contract: CONTRACT, MANIFEST, CONVENTIONS
  tools/                  lego_conform.py, lego_new.py, lego_inspect.py,
                          lego_types.py, lego_log.py
  templates/              nest, node, python starting points
  examples/               modules that conform today
modules/                  our modules; each one is generated, never hand-built
  tg-commands-module/     antseed.tg_commands       (60a renderer)
  tg-reply-target-module/ antseed.tg_reply_target   (60b resolver)
app/                      the composer: spawns modules, owns Telegram I/O
tests/                    behaviour tests + a conformance sweep over modules/
docs/                     decisions, command list, wiring notes
```

`lego/` is a copy of [Jayesh1512/lego](https://github.com/Jayesh1512/lego) at commit
`065d8d3`. It is deliberately not a submodule and never patched: the contract is a
dependency you upgrade by re-copying, and a local edit to the validator would make
every "it conforms" claim in this repo unverifiable. Read `lego/AGENTS.md` before
writing module code — it is the rules file, not decoration.

## Adding a module

Scaffold, do not copy:

```bash
python3 lego/tools/lego_new.py modules/<name>-module \
  --id antseed.<name> --title "<Title>" \
  --description "<One or two sentences, written for someone choosing a module.>" \
  --lang node          # or python; nest needs --build and a network
```

The scaffolder runs the validator on what it wrote, so a new module starts green. The
only file you should need to edit to make it do its job is `src/service.js`, inside the
`// ---- do the work here ----` block.

## Checking your work

```bash
# the validator, per module — ~45 checks, static + runtime
python3 lego/tools/lego_conform.py modules/tg-commands-module

# every module in the workspace
for m in modules/*/; do python3 lego/tools/lego_conform.py "$m" || echo "FAILED $m"; done

# what the workspace can do, as data (the form an app or composer consumes)
python3 lego/tools/lego_inspect.py modules --brief
python3 lego/tools/lego_inspect.py modules --json

# our own tests: conformance sweep + one behaviour test per module
python3 -m unittest discover -s tests -p 'test_*.py'

# say one thing to a module by hand
printf '%s' '{"contract":"1.0","callId":"c1","moduleId":"antseed.tg_commands","op":"run","input":{}}' \
  | node modules/tg-commands-module/src/main.js
```

## Rules that have already cost someone a day

- **Never edit `src/wire.js`.** It is generated from `schemas/` by
  `lego/tools/lego_types.py`. Change the schema, then regenerate — in the same commit.
- **stdout is the response channel.** One stray `console.log` corrupts the envelope and
  the app sees a crash. Log to stderr through the template's logger.
- **Never `process.exit()`.** It truncates piped stdout under load. Set
  `process.exitCode` and let the loop drain.
- **`exit 1` + an envelope is a handled error; no envelope is a crash.** They are not
  the same thing and the app must not conflate them.
- **A module reads nothing above its own directory.** Everything it needs is in
  `input`; everything it writes is declared in `effects`.
- **Pin exactly.** No `^`, no `~`, no `latest` in any manifest.

## Status

Nothing is built yet. The workspace, the vendored toolchain and two conforming module
skeletons exist; both skeletons still carry the template's no-op `run` and its empty
schemas. The next step is choosing which module to fill first.
