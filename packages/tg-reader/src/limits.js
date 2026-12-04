// Caps and budgets. Every number here is a deliberate ceiling, not a default to be
// raised casually: the model reads what we hand it, so an unbounded read is an
// unbounded bill and a worse answer.

export const LIMITS = Object.freeze({
  // One unread pass, per chat.
  unreadPerChat: 50,
  unreadCharCap: 8000,

  // A single message is truncated at this length so one 2 KB announcement cannot
  // eat the whole window.
  messageCharCap: 2000,

  // Escalation, when the model asks for more context around a target.
  contextBefore: 15,
  contextAfter: 8,
  contextMax: 60,

  // A forum topic read.
  threadLimit: 40,

  // Absolute ceiling on any single read, whatever the caller asks for.
  maxMessagesPerCall: 60,

  // Total characters any single tool call may return. Reported back as
  // budget.remainingChars so the model can see what it has spent.
  turnBudgetChars: 40000,

  // Telegram's own ceiling for message text, which is also the draft's ceiling.
  draftMaxChars: 4096,

  // How many raw messages a digest line samples before summarising.
  digestSamples: 3,

  // How much of a sampled message survives into the digest. A digest that truncates to
  // 90 chars is useless when the "noise" is an actual operations report — which is
  // exactly what a partner group looks like.
  digestSampleChars: 600,
});

/** Clamp an integer argument, falling back when it is absent or not a number. */
export function clampInt(value, lo, hi, fallback) {
  const top = Number.isFinite(hi) ? hi : fallback;
  const bottom = Number.isFinite(lo) ? lo : 0;
  const n = typeof value === 'number' ? value : Number.parseInt(String(value ?? ''), 10);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(top, Math.max(bottom, Math.trunc(n)));
}

export const charCost = (s) => (typeof s === 'string' ? s.length : 0);

/**
 * Keep rows until the character cap is reached. Never splits a row: an oversized
 * first row still comes back whole, because a truncated message is useless as
 * context and a silent drop is worse.
 */
export function fitToCharCap(rows, cap, costOf) {
  const kept = [];
  let used = 0;
  let dropped = 0;
  for (const row of rows) {
    const cost = costOf(row);
    if (kept.length > 0 && used + cost > cap) {
      dropped += 1;
      continue;
    }
    kept.push(row);
    used += cost;
  }
  return { kept, dropped, used };
}