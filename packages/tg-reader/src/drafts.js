// Draft construction.
//
// This toolkit never sends. The only write it performs against a chat is
// messages.saveDraft, which lands in the account's own client as an unsent,
// optionally threaded, draft — the human reads it, edits it, and presses send.
//
// Two Telegram facts shape everything here:
//   1. A draft belongs to a dialog (a topic, in forums). Saving a second draft for
//      the same dialog replaces the first. So this module refuses to pretend
//      otherwise and reports `replacesExisting` instead.
//   2. A draft may be threaded with InputReplyToMessage, which is the whole point:
//      the reply lands on the message it answers, not on whatever arrived last.

import { LIMITS } from './limits.js';

export class DraftError extends Error {
  constructor(message, problems = []) {
    super(message);
    this.name = 'DraftError';
    this.code = 'DRAFT_INVALID';
    this.problems = problems;
  }
}

/**
 * @param {{text: string, replyToMessageId?: number, threadId?: number, maxChars?: number}} input
 */
export function validateDraft(input = {}) {
  const maxChars = Number(input.maxChars ?? LIMITS.draftMaxChars) || LIMITS.draftMaxChars;
  const problems = [];
  const text = typeof input.text === 'string' ? input.text.trim() : '';

  if (!text) problems.push('text is empty: a draft with no text is not a draft, it clears one');
  if (text.length > maxChars) problems.push(`text is ${text.length} chars; the limit is ${maxChars}`);

  for (const field of ['replyToMessageId', 'threadId']) {
    const value = input[field];
    if (value === undefined || value === null) continue;
    if (!Number.isInteger(Number(value)) || Number(value) <= 0) {
      problems.push(`${field} must be a positive integer, got ${JSON.stringify(value)}`);
    }
  }

  if (problems.length) return { ok: false, problems, text };
  return { ok: true, problems: [], text };
}

/**
 * @param {{chatId: string, text: string, replyToMessageId?: number, threadId?: number, hasExistingDraft?: boolean}} input
 */
export function buildDraftRequest(input = {}) {
  const check = validateDraft(input);
  if (!check.ok) throw new DraftError(check.problems[0], check.problems);

  const replyToMessageId = input.replyToMessageId != null ? Number(input.replyToMessageId) : undefined;
  const threadId = input.threadId != null ? Number(input.threadId) : undefined;

  return {
    chatId: String(input.chatId),
    text: check.text,
    ...(replyToMessageId ? { replyToMessageId } : {}),
    ...(threadId ? { threadId } : {}),
    replacesExisting: Boolean(input.hasExistingDraft),
    // Stated in the result so the model can tell the human what it overwrote rather
    // than silently discarding a draft someone was in the middle of writing.
    threaded: Boolean(replyToMessageId || threadId),
  };
}