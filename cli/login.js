#!/usr/bin/env node
// One-time interactive login. Produces a session string; stores it in TG_SESSION_FILE
// with 0600 permissions.
//
// The session string is the account. Treat it like a password: it is not a token that
// can be rotated, and anyone holding it is logged in as the user.

import '@antseed/tg-reader/stdout-guard';
import { resolveApplication } from '@antseed/tg-reader';
import { readFileSync, writeFileSync, chmodSync, existsSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { stdin as input, stdout as output } from 'node:process';
import { TelegramClient, sessions } from 'teleproto';

const { StringSession } = sessions;
const SESSION_FILE = resolve(process.env.TG_SESSION_FILE || '.session');

let app;
try {
  app = resolveApplication(process.env);
} catch (err) {
  console.error(String(err.message ?? err));
  process.exit(2);
}

console.error(`application: profile=${app.profile} (api id ${app.apiId}, from ${app.source})`);
if (app.warning) console.error(`note: ${app.warning}`);

const { apiId, apiHash } = app;

const existing = existsSync(SESSION_FILE) ? readFileSync(SESSION_FILE, 'utf8').trim() : '';
const rl = createInterface({ input, output });

const client = new TelegramClient(new StringSession(existing), apiId, apiHash, { connectionRetries: 3 });
await client.connect();

if (await client.isUserAuthorized()) {
  const me = await client.getMe();
  console.error(`already logged in as ${me.firstName ?? ''} @${me.username ?? me.id}`);
  console.error(`session file: ${SESSION_FILE}`);
  await client.disconnect();
  rl.close();
  process.exit(0);
}

const phone = (await rl.question('phone (+9198...): ')).trim();

try {
  await client.start({
    phoneNumber: async () => phone,
    password: async () => (await rl.question('2FA password (blank if none): ')).trim(),
    phoneCode: async () => (await rl.question('login code from Telegram: ')).trim(),
    onError: (err) => console.error(String(err?.message ?? err)),
  });

  const me = await client.getMe();
  const session = client.session.save();
  mkdirSync(dirname(SESSION_FILE), { recursive: true });
  writeFileSync(SESSION_FILE, `${session}\n`, { mode: 0o600 });
  chmodSync(SESSION_FILE, 0o600);
  console.error(`logged in as ${me.firstName ?? ''} @${me.username ?? me.id} (id ${me.id})`);
  console.error(`session written to ${SESSION_FILE} (0600)`);
  console.error('export TG_SESSION_FILE to a path of your choosing, and never commit it.');
} catch (err) {
  console.error(`login failed: ${String(err?.message ?? err)}`);
  process.exitCode = 1;
} finally {
  await client.disconnect().catch(() => {});
  rl.close();
}