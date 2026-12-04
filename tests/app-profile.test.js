// The application identity is a real decision with a real consequence, so it is tested
// like one: the default must resolve without any env, and a half-configured pair must
// fail loudly rather than silently logging in as something nobody intended.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resolveApplication, PUBLISHED_PROFILES, DEFAULT_PROFILE } from '../packages/tg-reader/src/app-profile.js';
import { loadConfig } from '../packages/tg-reader/src/teleproto-adapter.js';

test('with no environment at all it resolves the published tdl pair', () => {
  const app = resolveApplication({});
  assert.equal(app.profile, DEFAULT_PROFILE);
  assert.equal(app.profile, 'tdl');
  assert.equal(app.apiId, PUBLISHED_PROFILES.tdl.apiId);
  assert.equal(app.apiHash, PUBLISHED_PROFILES.tdl.apiHash);
  assert.equal(app.published, true);
  assert.match(app.warning, /attributed to that app/);
});

test('the published pair matches the one kanban-workflow pins', () => {
  // Kept literal on purpose: if upstream changes it, this test is the tripwire.
  const app = resolveApplication({});
  assert.equal(app.apiId, 15055931);
  assert.equal(app.apiHash, '021d433426cbb920eeb95164498fe3d3');
});

test('a custom pair from TG_* wins and is marked as environment-sourced', () => {
  const app = resolveApplication({ TG_API_ID: '1234567', TG_API_HASH: 'abcdef0123456789' });
  assert.equal(app.profile, 'custom');
  assert.equal(app.apiId, 1234567);
  assert.equal(app.apiHash, 'abcdef0123456789');
  assert.equal(app.published, false);
  assert.equal(app.warning, null);
});

test('the repo-compatible TELEGRAM_* names are accepted too', () => {
  const app = resolveApplication({ TELEGRAM_API_ID: '7654321', TELEGRAM_API_HASH: 'deadbeef' });
  assert.equal(app.apiId, 7654321);
  assert.equal(app.published, false);
});

test('profile can be set with either env name', () => {
  assert.equal(resolveApplication({ TELEGRAM_APPLICATION_PROFILE: 'tdl' }).profile, 'tdl');
  assert.throws(() => resolveApplication({ TG_APP_PROFILE: 'nope' }), /must be one of/);
});

test('half a pair is rejected instead of mixing custom with published', () => {
  assert.throws(() => resolveApplication({ TG_API_ID: '1234567' }), /one half of a pair/);
  assert.throws(() => resolveApplication({ TG_API_HASH: 'abcdef' }), /one half of a pair/);
});

test('custom profile with nothing configured is an error, not a silent fallback', () => {
  assert.throws(() => resolveApplication({ TG_APP_PROFILE: 'custom' }), /no api id\/api hash/);
});

test('an api id that is not a positive int32 is rejected', () => {
  assert.throws(() => resolveApplication({ TG_API_ID: '0', TG_API_HASH: 'x' }), /32-bit/);
  assert.throws(() => resolveApplication({ TG_API_ID: '-5', TG_API_HASH: 'x' }), /32-bit/);
  assert.throws(() => resolveApplication({ TG_API_ID: '99999999999', TG_API_HASH: 'x' }), /32-bit/);
  assert.throws(() => resolveApplication({ TG_API_ID: 'abc', TG_API_HASH: 'x' }), /32-bit/);
});

test('loadConfig carries the profile through to the adapter', () => {
  const cfg = loadConfig({ TG_SESSION_FILE: '/tmp/definitely-not-a-session-file' });
  assert.equal(cfg.profile, 'tdl');
  assert.equal(cfg.publishedCredentials, true);
  assert.equal(cfg.apiId, PUBLISHED_PROFILES.tdl.apiId);
  assert.equal(cfg.session, '', 'a missing session file must not throw here');
});

test('loadConfig defaults the session file to ./.session, the path login writes', () => {
  // Regression: it used to read the session only when TG_SESSION_FILE was set, so a
  // fresh `npm run login` was invisible to every other entrypoint.
  const cfg = loadConfig({});
  assert.ok(cfg.sessionFile.endsWith('/.session'), `unexpected default: ${cfg.sessionFile}`);
  assert.equal(cfg.sessionFile.includes('undefined'), false);
});