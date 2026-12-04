// Raw Telegram rows -> the compact shape the model actually sees.
//
// The raw shape carries plenty the model does not need and cannot use: entity
// offsets, media objects, peer wrappers. Stripping here is not tidiness, it is the
// difference between a 400-token window and a 4,000-token one.

import { LIMITS } from './limits.js';

export function toIso(seconds) {
  const n = Number(seconds);
  if (!Number.isFinite(n) || n <= 0) return null;
  return new Date(n * 1000).toISOString();
}

/** Trim, collapse runs of blank lines, and cap. No other rewriting: it is their text. */
export function cleanText(text, cap = LIMITS.messageCharCap) {
  const s = String(text ?? '').replace(/\r\n/g, '\n').trim();
  if (!s) return '';
  const collapsed = s.replace(/\n{3,}/g, '\n\n');
  if (collapsed.length <= cap) return collapsed;
  return `${collapsed.slice(0, Math.max(0, cap - 1)).trimEnd()}…`;
}

/**
 * @param {import('./ports.js').RawMessage} raw
 * @param {{messageCharCap?: number}} [opts]
 */
export function normalizeMessage(raw, opts = {}) {
  const cap = opts.messageCharCap ?? LIMITS.messageCharCap;
  const from = raw?.from ?? {};
  return {
    messageId: Number(raw?.id ?? 0),
    date: toIso(raw?.date),
    from: {
      id: from.id != null ? String(from.id) : null,
      name: from.firstName || from.username || 'unknown',
      ...(from.username ? { username: from.username } : {}),
      isBot: Boolean(from.isBot),
    },
    text: cleanText(raw?.text, cap),
    ...(raw?.replyToId ? { replyToId: Number(raw.replyToId) } : {}),
    ...(raw?.threadId ? { threadId: Number(raw.threadId) } : {}),
    ...(raw?.mediaKind ? { mediaKind: String(raw.mediaKind) } : {}),
    ...(raw?.out ? { isOut: true } : {}),
  };
}

export function normalizeMessages(raws, opts = {}) {
  return (raws ?? [])
    .filter((r) => r && Number(r.id) > 0)
    .map((r) => normalizeMessage(r, opts));
}

/** One line of text per message, the way every Telegram client renders it. */
export function renderLine(msg) {
  const when = msg.date ? msg.date.slice(11, 16) : '--:--';
  const who = msg.from?.name ?? 'unknown';
  const body = msg.text || (msg.mediaKind ? `[${msg.mediaKind}]` : '[no text]');
  return `${when} ${who}: ${body}`;
}