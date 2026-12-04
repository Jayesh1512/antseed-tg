// Keeps the protocol channel clean.
//
// This is not defensive coding, it is a necessary workaround: teleproto writes a
// startup banner to *stdout* when it is imported, before any code in this repo runs.
// For a stdio MCP server stdout is the wire, so that single line corrupts the
// JSON-RPC stream and the client drops the connection.
//
// This file is PURE — importing it patches nothing, so tests and libraries can use
// makeGuardedWrite without hijacking their own stdout. Application entrypoints import
// `@antseed/tg-reader/stdout-guard`, which is the auto-installing variant, and must do
// so before anything that pulls in teleproto: ESM evaluates imports in order.
//
// The rule is deliberately narrow: a chunk that is a JSON-RPC frame (starts with `{`)
// goes to stdout untouched; anything else is library chatter and is rerouted to
// stderr. The MCP SDK writes each frame in a single `write()` call, so frames are never
// split across the boundary this checks.

const isFrame = (text) => text.trimStart().startsWith('{');

/**
 * Pure, testable core: a write function that routes frames to stdout and noise to stderr.
 * @param {{stdout: {write: Function}, stderr: {write: Function}}} streams
 */
export function makeGuardedWrite({ stdout, stderr }) {
  const writeOut = stdout.write.bind(stdout);
  const writeErr = stderr.write.bind(stderr);

  return function guardedWrite(chunk, encoding, callback) {
    let text;
    try {
      if (typeof chunk === 'string') {
        text = chunk;
      } else if (chunk instanceof Uint8Array) {
        text = Buffer.from(chunk).toString(typeof encoding === 'string' ? encoding : 'utf8');
      } else {
        return writeOut(chunk, encoding, callback);
      }
    } catch {
      return writeOut(chunk, encoding, callback);
    }

    const done = typeof encoding === 'function' ? encoding : callback;

    if (isFrame(text) || text.trim() === '') {
      return writeOut(chunk, encoding, callback);
    }

    try {
      writeErr(text);
    } catch {
      /* a failed diagnostic write must never break the call */
    }
    if (typeof done === 'function') done();
    return true;
  };
}

let installed = false;

/** Patch a stdout so nothing but protocol frames reaches the wire. */
export function installStdoutGuard({ force = false, stdout = process.stdout, stderr = process.stderr } = {}) {
  if (installed && !force) return false;
  stdout.write = makeGuardedWrite({ stdout, stderr });
  installed = true;
  return true;
}

export function isGuardInstalled() {
  return installed;
}