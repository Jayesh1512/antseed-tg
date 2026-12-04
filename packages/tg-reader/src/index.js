// Public surface of the reader package. Importing this must never connect to
// Telegram: only teleproto-adapter.js does, and only when its factory is called.

export { LIMITS, clampInt, charCost, fitToCharCap } from './limits.js';
export { PORT_METHODS, assertPort } from './ports.js';
export { normalizeMessage, normalizeMessages, cleanText, toIso, renderLine } from './normalize.js';
export { WHY, PRIORITY, classify, buildCandidates, mentionsUsername, looksLikeQuestion } from './candidates.js';
export { cursorOf, hasUnread, rankDialogs, planChat } from './unread.js';
export { DraftError, validateDraft, buildDraftRequest } from './drafts.js';
export { makeGuardedWrite, installStdoutGuard, isGuardInstalled } from './stdout-guard.js';
export { TgService } from './service.js';
export { createTeleprotoPort, loadConfig, markedId, peerIdentity } from './teleproto-adapter.js';