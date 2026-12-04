// Protocol-level smoke test: spawn the MCP server exactly as an agent would, complete
// the initialize handshake, list tools, and call one tool that needs no credentials.
import { spawn } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';

const child = spawn(process.execPath, ['mcp/server.js'], {
  stdio: ['pipe', 'pipe', 'pipe'],
  env: { ...process.env, TG_API_ID: '', TG_API_HASH: '' },
});

let stdout = '';
let stderr = '';
child.stdout.on('data', (d) => (stdout += d));
child.stderr.on('data', (d) => (stderr += d));

function send(obj) {
  child.stdin.write(`${JSON.stringify(obj)}\n`);
}

send({
  jsonrpc: '2.0',
  id: 1,
  method: 'initialize',
  params: { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'smoke', version: '0' } },
});

await sleep(700);
send({ jsonrpc: '2.0', method: 'notifications/initialized' });
send({ jsonrpc: '2.0', id: 2, method: 'tools/list' });
await sleep(700);
send({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'tg_list_chats', arguments: {} } });
await sleep(900);

child.kill();
await sleep(100);

const frames = stdout
  .split('\n')
  .filter((l) => l.trim().startsWith('{'))
  .map((l) => JSON.parse(l));

const init = frames.find((f) => f.id === 1);
const list = frames.find((f) => f.id === 2);
const call = frames.find((f) => f.id === 3);

console.log(JSON.stringify({
  handshake: {
    serverName: init?.result?.serverInfo?.name,
    protocol: init?.result?.protocolVersion,
    capabilities: Object.keys(init?.result?.capabilities ?? {}),
  },
  toolsListed: list?.result?.tools?.length,
  toolNames: list?.result?.tools?.map((t) => t.name),
  unauthenticatedCall: {
    isError: call?.result?.isError,
    payload: JSON.parse(call?.result?.content?.[0]?.text ?? '{}'),
  },
  stderrWasJsonLines: stderr.split('\n').filter(Boolean).every((l) => { try { JSON.parse(l); return true; } catch { return false; } }),
}, null, 2));

process.exit(0);