// The domain. One class, one public method per op.
// Spec: spec/CONVENTIONS.md section 7.
//
// Everything this module knows arrives in `payload`. It never reads a file, never reads
// the clock and never formats with a locale: all three would make the same snapshot
// render differently on two machines, and a command reply that changes when its data has
// not changed is a bug nobody can reproduce.

const { LegoError } = require('./errors');

const DEFAULT_MAX_CHARS = 3800; // Telegram caps at 4096; leave room for the envelope.
const DEFAULT_LIMIT = 15;

const HELP = [
  'Antseed pipeline commands',
  '/status — last run per stage',
  '/pipeline — companies, scored, contacts, drafts, sent today',
  '/drafts — pending drafts, grouped by company',
  '/replies — open threads and who owes the next message',
  '/help — this list',
].join('\n');

/** "2026-12-04T13:47:09.000Z" -> "13:47". Only the string is trusted, never Date. */
function clockOf(iso) {
  const m = /T(\d{2}:\d{2})/.exec(String(iso || ''));
  return m ? m[1] : null;
}

function num(n) {
  return typeof n === 'number' && Number.isFinite(n) ? String(Math.trunc(n)) : '—';
}

function statusLine(stage) {
  const at = clockOf(stage.lastRunAt);
  const state = stage.status || 'idle';
  const head = at ? `${stage.name} ${at} ${state}` : `${stage.name} ${state}`;
  return stage.detail ? `${head} — ${stage.detail}` : head;
}

function renderStatus(snap) {
  const stages = Array.isArray(snap.stages) ? snap.stages : [];
  if (!stages.length) return 'status · no stage data in the snapshot';
  const asOf = clockOf(snap.generatedAt);
  return [asOf ? `status · read ${asOf}` : 'status', ...stages.map(statusLine)].join('\n');
}

function renderPipeline(snap) {
  const p = snap.pipeline || {};
  return [
    'pipeline',
    `${num(p.companies)} companies · ${num(p.scored)} scored · ${num(p.contacts)} contacts`,
    `${num(p.draftsPending)} drafts pending · ${num(p.sentToday)} sent today`,
  ].join('\n');
}

function renderDrafts(snap, limit) {
  const drafts = Array.isArray(snap.drafts) ? snap.drafts : [];
  if (!drafts.length) return { text: 'drafts · none pending', truncated: false };

  const order = [];
  const groups = new Map();
  for (const d of drafts) {
    const key = d.company || '(no company)';
    if (!groups.has(key)) {
      groups.set(key, []);
      order.push(key);
    }
    groups.get(key).push(d);
  }

  const lines = [`drafts · ${drafts.length} pending`];
  let shown = 0;
  let truncated = false;

  for (const company of order) {
    const rows = groups.get(company);
    if (shown >= limit) {
      truncated = true;
      break;
    }
    lines.push(`${company} (${rows.length})`);
    for (const r of rows) {
      if (shown >= limit) {
        truncated = true;
        break;
      }
      lines.push(`  ${r.code}${r.person ? ` · ${r.person}` : ''}`);
      shown += 1;
    }
    if (truncated) break;
  }

  if (truncated) lines.push(`+${drafts.length - shown} more`);
  return { text: lines.join('\n'), truncated };
}

function renderReplies(snap, limit) {
  const replies = Array.isArray(snap.replies) ? snap.replies : [];
  if (!replies.length) return { text: 'replies · no open threads', truncated: false };

  const lines = [`replies · ${replies.length} open`];
  let shown = 0;
  let truncated = false;

  for (const r of replies) {
    if (shown >= limit) {
      truncated = true;
      break;
    }
    const at = clockOf(r.lastMessageAt);
    const who = r.person ? `${r.company} · ${r.person}` : String(r.company);
    lines.push(`${who} · ${r.waitingOn === 'us' ? 'we owe a reply' : 'waiting on them'}${at ? ` · ${at}` : ''}`);
    shown += 1;
  }

  if (truncated) lines.push(`+${replies.length - shown} more`);
  return { text: lines.join('\n'), truncated };
}

/** Cut on a line boundary so a capped reply never ends mid-word. */
function capText(text, maxChars) {
  if (text.length <= maxChars) return { text, truncated: false };
  const marker = '\n… (truncated)';
  const budget = Math.max(0, maxChars - marker.length);
  const cut = text.slice(0, budget);
  const lastBreak = cut.lastIndexOf('\n');
  const body = lastBreak > 0 ? cut.slice(0, lastBreak) : cut;
  return { text: body + marker, truncated: true };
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
    const command = String(payload.command || '').toLowerCase();
    const snap = payload.snapshot || {};
    const opts = payload.options || {};
    const maxChars = opts.maxChars || DEFAULT_MAX_CHARS;
    const limit = opts.limit || DEFAULT_LIMIT;

    this.log.info('rendering command', { command, stages: (snap.stages || []).length });

    // ---- do the work here -------------------------------------------------
    let text;
    let truncated = false;
    let known = true;

    switch (command) {
      case 'help':
        text = HELP;
        break;
      case 'status':
        text = renderStatus(snap);
        break;
      case 'pipeline':
        text = renderPipeline(snap);
        break;
      case 'drafts': {
        const r = renderDrafts(snap, limit);
        text = r.text;
        truncated = r.truncated;
        break;
      }
      case 'replies': {
        const r = renderReplies(snap, limit);
        text = r.text;
        truncated = r.truncated;
        break;
      }
      default:
        known = false;
        text = 'Unknown command. /help';
    }

    const capped = capText(text, maxChars);
    // -----------------------------------------------------------------------

    this.log.info('rendered command', { command, chars: capped.text.length, truncated: capped.truncated });

    /** @type {import('./wire').RunOutput} */
    return {
      command,
      known,
      text: capped.text,
      truncated: capped.truncated || truncated,
    };
  }
}

module.exports = { TaskService, LegoError, HELP, capText };
