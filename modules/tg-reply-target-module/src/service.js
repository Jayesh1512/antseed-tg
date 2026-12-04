// The domain. One class, one public method per op.
// Spec: spec/CONVENTIONS.md section 7.
//
// Given a window of messages and who "me" is, decide which message a reply must land on.
// Pure: no clock, no files, no network. The ranking is deliberately explainable — every
// pick carries a SCREAMING_SNAKE reason, because "why did the bot reply there?" is the
// question that gets asked the first time it is wrong.

const { LegoError } = require('./errors');

const WHY = {
  REPLY_TO_ME: 'REPLY_TO_ME',
  MENTION: 'MENTION',
  THREAD_MEMBER: 'THREAD_MEMBER',
  QUESTION: 'QUESTION',
};

const PRIORITY = {
  [WHY.REPLY_TO_ME]: 1,
  [WHY.MENTION]: 2,
  [WHY.THREAD_MEMBER]: 3,
  [WHY.QUESTION]: 4,
};

const CONFIDENCE = {
  [WHY.REPLY_TO_ME]: 'high',
  [WHY.MENTION]: 'high',
  [WHY.THREAD_MEMBER]: 'medium',
  [WHY.QUESTION]: 'medium',
};

const QUESTION_START =
  /^(can|could|do|does|did|would|will|should|how|what|when|where|who|why|which|is|are|any|anyone|anybody)\b/i;

function mentions(text, username) {
  if (!username) return false;
  return String(text || '').toLowerCase().includes(`@${String(username).toLowerCase()}`);
}

function looksLikeQuestion(text) {
  const t = String(text || '').trim();
  if (!t) return false;
  return t.endsWith('?') || (QUESTION_START.test(t) && t.length <= 400);
}

/**
 * Rank one message, or return null when it is not worth answering.
 * @param {object} msg
 * @param {{username: string, myIds: Set<number>, myThreads: Set<number>}} ctx
 */
function classify(msg, ctx) {
  if (msg.isOut) return null; // our own message is never the thing we reply to
  if (msg.replyToId && ctx.myIds.has(msg.replyToId)) return WHY.REPLY_TO_ME;
  if (mentions(msg.text, ctx.username)) return WHY.MENTION;
  if (msg.threadId && ctx.myThreads.has(msg.threadId)) return WHY.THREAD_MEMBER;
  if (looksLikeQuestion(msg.text)) return WHY.QUESTION;
  return null;
}

class TaskService {
  /**
   * @param {import('./ports').ServiceDeps} deps
   */
  constructor({ clock, log }) {
    this.clock = clock;
    this.log = log;
  }

  /**
   * The 'run' op. Return the `output` object, or throw a LegoError.
   * @param {import('./wire').RunInput} payload
   * @returns {Promise<import('./wire').RunOutput>}
   */
  async run(payload) {
    const me = payload.me || {};
    const maxCandidates = (payload.options && payload.options.maxCandidates) || 5;

    // ---- do the work here -------------------------------------------------
    const messages = (Array.isArray(payload.messages) ? payload.messages : [])
      .filter((m) => m && Number.isInteger(m.messageId) && m.messageId > 0)
      .slice()
      .sort((a, b) => a.messageId - b.messageId);

    const ctx = {
      username: me.username,
      myIds: new Set(messages.filter((m) => m.isOut).map((m) => m.messageId)),
      myThreads: new Set(messages.filter((m) => m.isOut && m.threadId).map((m) => m.threadId)),
    };

    const ranked = [];
    for (const msg of messages) {
      const why = classify(msg, ctx);
      if (why) ranked.push({ messageId: msg.messageId, why, fromName: msg.fromName || 'unknown' });
    }

    // Best reason first; newest first inside a reason, because the message that still
    // needs an answer is almost always the most recent one.
    ranked.sort((a, b) => (PRIORITY[a.why] - PRIORITY[b.why]) || (b.messageId - a.messageId));

    const candidates = ranked.slice(0, maxCandidates);
    const best = candidates[0] || null;

    this.log.info('resolved reply target', { candidates: candidates.length, picked: best ? best.why : 'none' });

    /** @type {import('./wire').RunOutput} */
    const output = {
      targetId: best ? best.messageId : null,
      reason: best ? best.why : 'NO_CANDIDATE',
      confidence: best ? CONFIDENCE[best.why] : 'none',
      candidates,
    };
    // -----------------------------------------------------------------------

    return output;
  }
}

module.exports = { TaskService, LegoError, WHY, PRIORITY, CONFIDENCE };