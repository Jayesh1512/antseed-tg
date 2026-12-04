// Resolving a human-provided chat *name* to exactly one dialog.
//
// Kept pure and separate from the adapter because the failure mode is expensive: a
// fuzzy match that picks the wrong group and drafts into it. Exact title wins; a partial
// match is only accepted when it is unique; anything else is an error the caller can act
// on, never a guess.

/**
 * @param {Array<{chatId: string, title?: string}>} dialogs
 * @param {string} query
 * @returns {{chatId: string, title?: string}}
 */
export function matchDialogsByTitle(dialogs, query) {
  const needle = String(query ?? '').trim().toLowerCase();
  if (!needle) throw new Error('chat title is empty');

  const list = dialogs ?? [];
  const exact = list.filter((d) => String(d.title ?? '').toLowerCase() === needle);
  const partial = list.filter((d) => String(d.title ?? '').toLowerCase().includes(needle));
  const matches = exact.length ? exact : partial;

  if (!matches.length) {
    throw new Error(`no chat titled "${query}" among ${list.length} loaded dialogs`);
  }
  if (matches.length > 1) {
    const titles = matches.map((d) => `${d.title} (${d.chatId})`).join(', ');
    throw new Error(`"${query}" is ambiguous: ${titles}`);
  }
  return matches[0];
}