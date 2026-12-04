#!/usr/bin/env node
// The safest possible end-to-end write test: draft into Saved Messages.
//
// Saved Messages is a chat with yourself. The draft appears in your own Telegram app
// and reaches nobody, so this proves the whole chain — session, peer resolution,
// SaveDraft with a thread id, and the read-back — without touching a real group.
//
//   npm run draft-test                 # draft into Saved Messages
//   npm run draft-test -- --inspect     # show the draft, change nothing
//   npm run draft-test -- --clear       # remove it again

import '@antseed/tg-reader/stdout-guard';
import { createTeleprotoPort, TgService } from '@antseed/tg-reader';

const args = new Set(process.argv.slice(2));
const port = await createTeleprotoPort({ log: (m, e) => console.error(JSON.stringify({ m, ...e })) });

try {
  const service = new TgService({ port });
  const target = 'me';
  const text = 'antseed-tg draft test — this is a draft, nothing was sent. Safe to delete.';

  if (args.has('--inspect')) {
    console.log(JSON.stringify({ step: 'inspect', drafts: await service.listDrafts() }, null, 2));
  } else if (args.has('--clear')) {
    console.log(JSON.stringify({ step: 'clear', result: await service.clearDraft({ chat: target }) }, null, 2));
  } else {
    const saved = await service.saveDraft({ chat: target, text });
    const drafts = await service.listDrafts();
    console.log(JSON.stringify({ step: 'draft', saved, drafts }, null, 2));
    console.error('\nOpen Saved Messages in Telegram: the draft should be sitting there, unsent.');
    console.error('Remove it with: npm run draft-test -- --clear');
  }
} finally {
  await port.close();
}