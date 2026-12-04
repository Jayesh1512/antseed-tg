// Which unread messages are worth the model's attention, and which are noise.
//
// In a busy group most unread messages are not addressed to anyone. Handing all of
// them to the model costs tokens and makes it draft into conversations it was never
// part of. This file is the filter, and the digest line it produces is deliberately
// one line: enough to prove nothing was hidden, short enough that the model does not
// try to read it.

import { LIMITS, charCost, fitToCharCap } from './limits.js';
import { cleanText } from './normalize.js';

export const WHY = Object.freeze({
  REPLY_TO_ME: 'reply_to_me',
  MENTION: 'mention',
  THREAD_MEMBER: 'thread_member',
  QUESTION: 'question',
});

const PRIORITY = {
  [WHY.REPLY_TO_ME]: 1,
  [WHY.MENTION]: 2,
  [WHY.THREAD_MEMBER]: 3,
  [WHY.QUESTION]: 4,
};

const QUESTION_START =
  /^(can|could|do|does|did|would|will|should|how|what|when|where|who|why|which|is|are|any|anyone|anybody)\b/i;

export function mentionsUsername(text, username) {
  if (!username) return false;
  const handle = `@${String(username).toLowerCase()}`;
  return String(text ?? '').toLowerCase().includes(handle);
}

export function looksLikeQuestion(text) {
  const t = String(text ?? '').trim();
  if (!t) return false;
  if (t.endsWith('?')) return true;
  return QUESTION_START.test(t) && t.length <= 400;
}

/**
 * Why this message is a candidate, or null when it is not.
 * @param {{text: string, replyToId?: number, threadId?: number, isOut?: boolean}} msg
 * @param {{username?: string, selfMessageIds?: Set<number>, myThreadIds?: Set<number>}} ctx
 */
export function classify(msg, ctx = {}) {
  if (!msg || msg.isOut) return null;
  const text = msg.text ?? '';

  if (msg.replyToId && ctx.selfMessageIds?.has(Number(msg.replyToId))) return WHY.REPLY_TO_ME;
  if (mentionsUsername(text, ctx.username)) return WHY.MENTION;
  if (msg.threadId && ctx.myThreadIds?.has(Number(msg.threadId))) return WHY.THREAD_MEMBER;
  if (looksLikeQuestion(text)) return WHY.QUESTION;
  return null;
}

function previewFrom(msg, cap = 600) {
  const text = cleanText(msg.text, cap);
  return {
    messageId: msg.messageId,
    from: msg.from?.name ?? 'unknown',
    ...(msg.from?.isBot ? { fromBot: true } : {}),
    text,
    ...(text.endsWith('…') ? { truncated: true } : {}),
  };
}

/**
 * Split a read window into ranked candidates and a one-line digest of everything
 * else. Newest first within a priority band, because the message that still needs a
 * reply is almost always the most recent one.
 */
export function buildCandidates(messages, ctx = {}, opts = {}) {
  const digestSamples = opts.digestSamples ?? LIMITS.digestSamples;
  const digestSampleChars = opts.digestSampleChars ?? LIMITS.digestSampleChars;
  const charCap = opts.charCap ?? LIMITS.unreadCharCap;

  const rows = [];
  const others = [];

  for (const msg of messages ?? []) {
    const why = classify(msg, ctx);
    if (why) rows.push({ ...msg, why, priority: PRIORITY[why] });
    else others.push(msg);
  }

  rows.sort((a, b) => (a.priority - b.priority) || (b.messageId - a.messageId));

  const { kept, dropped, used } = fitToCharCap(rows, charCap, (r) => charCost(r.text) + 160);

  const mentions = rows.filter((r) => r.why === WHY.MENTION).length;
  const replies = rows.filter((r) => r.why === WHY.REPLY_TO_ME).length;
  const dates = (messages ?? []).map((m) => m.date).filter(Boolean).sort();

  return {
    candidates: kept,
    droppedByCharCap: dropped,
    charsUsed: used,
    digest: {
      otherMessages: others.length + dropped,
      otherMentions: mentions,
      repliesToYou: replies,
      botMessages: (messages ?? []).filter((m) => m.from?.isBot).length,
      oldest: dates[0] ?? null,
      newest: dates[dates.length - 1] ?? null,
      samples: others.slice(-digestSamples).map((m) => previewFrom(m, digestSampleChars)),
    },
  };
}

export { PRIORITY };