#!/usr/bin/env node
// Who am I talking to Telegram as? Read-only.

import '@antseed/tg-reader/stdout-guard';
import { createTeleprotoPort, TgService } from '@antseed/tg-reader';

const port = await createTeleprotoPort({ log: (m, e) => console.error(JSON.stringify({ m, ...e })) });
try {
  const service = new TgService({ port });
  const me = await service.self();
  const chats = await service.listChats({ limit: 200, unreadOnly: true });
  console.log(JSON.stringify({ me, unreadChats: chats.count, chats: chats.chats }, null, 2));
} finally {
  await port.close();
}