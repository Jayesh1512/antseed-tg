#!/usr/bin/env node
// End-to-end read smoke test against the real account. Deliberately read-only:
// it passes advance_read:false, so nothing is marked as read and no draft is written.
//
//   node cli/smoke.js               # every chat with unread, dry run
//   node cli/smoke.js @somegroup    # one chat

import '@antseed/tg-reader/stdout-guard';
import { createTeleprotoPort, TgService } from '@antseed/tg-reader';

const chat = process.argv[2];
const port = await createTeleprotoPort({ log: (m, e) => console.error(JSON.stringify({ m, ...e })) });

try {
  const service = new TgService({ port });
  const me = await service.self();
  const plan = await service.unread({ chat, perChat: 20, advanceRead: false });

  const report = {
    me,
    dryRun: true,
    wroteDraft: false,
    advancedRead: false,
    totals: plan.totals,
    chats: plan.chats.map((c) => ({
      chat: c.chat,
      title: c.title,
      unread: c.unread,
      messagesRead: c.messagesRead,
      candidates: c.candidates.map((m) => ({
        messageId: m.messageId,
        why: m.why,
        from: m.from.name,
        preview: m.text.slice(0, 120),
      })),
      digest: c.digest,
    })),
  };
  console.log(JSON.stringify(report, null, 2));
} finally {
  await port.close();
}