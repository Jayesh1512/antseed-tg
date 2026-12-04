#!/usr/bin/env node
// MCP server over stdio.
//
// The first import is not decoration: teleproto writes a banner to stdout when it is
// imported, and stdout is the MCP wire. The guard must be evaluated before anything
// that pulls teleproto in, and ESM evaluates imports in order.
import '@antseed/tg-reader/stdout-guard';

// stdout is the MCP wire: nothing but protocol frames may be written to it. All
// diagnostics go to stderr, which is also why every helper here logs with a single
// `log()` that writes to stderr and swallows its own failures.
//
// The Telegram connection is lazy. The server starts, lists its tools and stays alive
// with no credentials at all; a tool call is the first thing that needs a session, and
// it fails there with a message a human can act on.

import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import { TgService, createTeleprotoPort } from '@antseed/tg-reader';
import { TOOLS, toolDescriptors } from './tools.js';

const VERSION = '0.1.0';

function log(msg, extra) {
  try {
    const line = { ts: new Date().toISOString(), msg, ...(extra ?? {}) };
    process.stderr.write(`${JSON.stringify(line)}\n`);
  } catch {
    /* logging must never break a call */
  }
}

const BY_NAME = new Map(TOOLS.map((t) => [t.name, t]));
const toolResult = (value) => ({ content: [{ type: 'text', text: JSON.stringify(value, null, 2) }] });

function errorResult(err) {
  const message = String(err?.message ?? err);
  const code = err?.code
    ?? (err instanceof TypeError ? 'BAD_ARGUMENTS' : /session|not authorised|api id|api hash/.test(message) ? 'NOT_AUTHORISED' : 'UPSTREAM_ERROR');
  return {
    content: [{ type: 'text', text: JSON.stringify({ error: { code, message, ...(err?.problems ? { problems: err.problems } : {}) } }, null, 2) }],
    isError: true,
  };
}

let servicePromise = null;

function getService() {
  if (!servicePromise) {
    log('connecting to telegram');
    servicePromise = createTeleprotoPort({ log })
      .then((port) => {
        log('telegram connected');
        return new TgService({ port });
      })
      .catch((err) => {
        servicePromise = null; // let the next call retry instead of caching a dead client
        throw err;
      });
  }
  return servicePromise;
}

const server = new Server(
  { name: 'antseed-tg', version: VERSION },
  { capabilities: { tools: {} } },
);

server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: toolDescriptors() }));

server.setRequestHandler(CallToolRequestSchema, async (request) => {
  const name = request?.params?.name;
  const tool = BY_NAME.get(name);
  if (!tool) return errorResult(Object.assign(new Error(`unknown tool: ${name}`), { code: 'UNKNOWN_TOOL' }));

  const args = request?.params?.arguments ?? {};
  try {
    const service = await getService();
    const result = await tool.handler(service, args);
    log('tool ok', { tool: name });
    return toolResult(result);
  } catch (err) {
    log('tool failed', { tool: name, error: String(err?.message ?? err) });
    return errorResult(err);
  }
});

// A tiny self-check that needs no session: proves the contract is well-formed before
// anyone wires this into an agent.
function selfCheck() {
  const problems = [];
  const seen = new Set();
  for (const t of TOOLS) {
    if (!/^[a-z][a-z0-9_]*$/.test(t.name)) problems.push(`${t.name}: name must be snake_case`);
    if (seen.has(t.name)) problems.push(`${t.name}: duplicate name`);
    seen.add(t.name);
    if (!t.description || t.description.length < 60) problems.push(`${t.name}: description too short to guide a model`);
    if (t.inputSchema?.type !== 'object') problems.push(`${t.name}: inputSchema.type must be object`);
    if (typeof t.handler !== 'function') problems.push(`${t.name}: handler missing`);
    for (const req of t.inputSchema?.required ?? []) {
      if (!t.inputSchema?.properties?.[req]) problems.push(`${t.name}: required ${req} has no property definition`);
    }
  }
  return problems;
}

const arg = process.argv[2];
if (arg === '--list-tools') {
  process.stdout.write(`${JSON.stringify(toolDescriptors(), null, 2)}\n`);
} else if (arg === '--self-check') {
  const problems = selfCheck();
  process.stdout.write(problems.length ? `FAIL\n${problems.join('\n')}\n` : `OK ${TOOLS.length} tools\n`);
  process.exitCode = problems.length ? 1 : 0;
} else {
  const transport = new StdioServerTransport();
  await server.connect(transport);
  log('mcp server ready', { tools: TOOLS.length, version: VERSION });
}