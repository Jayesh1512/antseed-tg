// Which Telegram *application* this client presents itself as.
//
// MTProto requires an api_id/api_hash on every login handshake; there is no way around
// that. What is optional is having a human supply it — a known public pair can be
// built in, which is what `kanban-workflow` does with TELEGRAM_APPLICATION_PROFILE=tdl
// and what this module mirrors, so the two repos can share one .env.
//
// What that costs, stated plainly because it is easy to forget:
//   - Telegram attributes every session under this pair to tdl's application, not to
//     yours. If that app id is throttled or blocked upstream, every deployment using it
//     breaks at once and no code change here can fix it.
//   - It is pinned to an upstream version because upstream can change it.
//   - It is an application identity, not an account credential: it is public by design
//     and is not the thing that protects the account. The session file is.
//
// Set TG_APP_PROFILE=custom (or TELEGRAM_APPLICATION_PROFILE=custom) with your own pair
// from https://my.telegram.org/apps when the identity needs to be yours.

export const PUBLISHED_PROFILES = Object.freeze({
  tdl: Object.freeze({
    apiId: 15055931,
    apiHash: '021d433426cbb920eeb95164498fe3d3',
    source: 'iyear/tdl v0.20.4 (pkg/tclient/app.go, AppBuiltin)',
  }),
});

export const DEFAULT_PROFILE = 'tdl';
export const ALLOWED_PROFILES = Object.freeze(['tdl', 'custom']);

const INT32_MAX = 2_147_483_647;

const first = (env, keys) => {
  for (const k of keys) {
    const v = env?.[k];
    if (typeof v === 'string' && v.trim()) return v.trim();
  }
  return null;
};

/**
 * Resolve the application credentials.
 *
 * @param {Record<string, string|undefined>} [env]
 * @returns {{profile: string, apiId: number, apiHash: string, source: string, published: boolean, warning: string|null}}
 */
export function resolveApplication(env = process.env) {
  const profile = (first(env, ['TG_APP_PROFILE', 'TELEGRAM_APPLICATION_PROFILE']) ?? DEFAULT_PROFILE).toLowerCase();
  if (!ALLOWED_PROFILES.includes(profile)) {
    throw new Error(`application profile must be one of ${ALLOWED_PROFILES.join(' | ')}, got ${JSON.stringify(profile)}`);
  }

  const id = first(env, ['TG_API_ID', 'TELEGRAM_API_ID']);
  const hash = first(env, ['TG_API_HASH', 'TELEGRAM_API_HASH']);

  // Never mix one custom half with a published half: that pair exists nowhere and the
  // login fails with a bare "api_id_invalid" that says nothing about the real mistake.
  if (Boolean(id) !== Boolean(hash)) {
    throw new Error('set both api id and api hash, or neither — one half of a pair is not a pair');
  }

  if (id && hash) {
    const apiId = Number(id);
    if (!Number.isSafeInteger(apiId) || apiId <= 0 || apiId > INT32_MAX) {
      throw new Error(`api id must be a positive 32-bit integer, got ${JSON.stringify(id)}`);
    }
    return {
      profile: 'custom',
      apiId,
      apiHash: hash,
      source: 'environment',
      published: false,
      warning: null,
    };
  }

  if (profile === 'custom') {
    throw new Error('profile is "custom" but no api id/api hash were provided');
  }

  const published = PUBLISHED_PROFILES[profile];
  if (!published) throw new Error(`no published credentials bundled for profile ${profile}`);

  return {
    profile,
    apiId: published.apiId,
    apiHash: published.apiHash,
    source: published.source,
    published: true,
    warning: `using the published ${profile} application pair (${published.source}) — sessions are attributed to that app, not yours`,
  };
}