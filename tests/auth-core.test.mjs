import test from 'node:test';
import assert from 'node:assert/strict';

import {
  CODEX_CLIENT_ID,
  DEFAULT_AVATAR_DATA_URI,
  OPENAI_AUTH_BASE,
  base64UrlEncodeJson,
  buildAuthInstallCommand,
  buildLegacySessionSnapshot,
  buildOfficialAuthConfig,
  classifyDeviceAuthFailure,
  classifySessionHttpFailure,
  decodeJwtPayload,
  extractIdTokenProfile,
  extractWebSessionProfile,
  sanitizePollIntervalMs,
  utf8ToBase64
} from '../extension/lib/auth-core.js';

function makeFakeJwt(payload, header = { alg: 'RS256', typ: 'JWT' }) {
  return `${base64UrlEncodeJson(header)}.${base64UrlEncodeJson(payload)}.fake-signature`;
}

test('base64UrlEncodeJson and decodeJwtPayload support UTF-8 round-trip', () => {
  const jwt = makeFakeJwt({
    email: 'dev@example.com',
    name: '中文测试用户',
    exp: 1900000000,
    'https://api.openai.com/auth': {
      chatgpt_account_id: 'acc_123',
      chatgpt_plan_type: 'plus',
      chatgpt_user_id: 'user_456'
    }
  });

  const decoded = decodeJwtPayload(jwt);
  assert.equal(decoded.name, '中文测试用户');
  assert.equal(decoded.email, 'dev@example.com');
  assert.equal(decoded['https://api.openai.com/auth'].chatgpt_account_id, 'acc_123');
});

test('decodeJwtPayload returns null for malformed JWT', () => {
  assert.equal(decodeJwtPayload('not-a-jwt'), null);
  assert.equal(decodeJwtPayload('a.b'), null);
  assert.equal(decodeJwtPayload('a.!!!.c'), null);
  assert.equal(decodeJwtPayload(null), null);
});

test('extractIdTokenProfile extracts claims aligned with openai/codex token_data.rs', () => {
  const idToken = makeFakeJwt({
    exp: 1800000000,
    'https://api.openai.com/profile': { email: 'fallback@example.com', name: 'Profile Name' },
    'https://api.openai.com/auth': {
      chatgpt_account_id: 'org_999',
      chatgpt_plan_type: 'Pro',
      user_id: 'u_777'
    }
  });
  const accessToken = makeFakeJwt({ exp: 1850000000 });

  const profile = extractIdTokenProfile(idToken, accessToken);
  assert.equal(profile.email, 'fallback@example.com');
  assert.equal(profile.name, 'Profile Name');
  assert.equal(profile.accountId, 'org_999');
  assert.equal(profile.userId, 'u_777');
  assert.equal(profile.planType, 'pro');
  assert.equal(profile.expiresAt, new Date(1850000000 * 1000).toISOString());
});

test('buildOfficialAuthConfig builds Codex-compatible auth.json with oauth_provenance', () => {
  const idToken = makeFakeJwt({
    email: 'codex@example.com',
    exp: 1800000000,
    'https://api.openai.com/auth': {
      chatgpt_account_id: 'acct_official',
      chatgpt_plan_type: 'plus',
      chatgpt_user_id: 'user_official'
    }
  });
  const fixedNow = new Date('2026-12-06T00:00:00.000Z');
  const config = buildOfficialAuthConfig(
    {
      id_token: idToken,
      access_token: 'access_tok',
      refresh_token: 'rt_real_token'
    },
    fixedNow
  );

  assert.equal(config.auth_mode, 'chatgpt');
  assert.equal(config.OPENAI_API_KEY, null);
  assert.equal(config.last_refresh, '2026-12-06T00:00:00.000Z');
  assert.deepEqual(config.tokens, {
    id_token: idToken,
    access_token: 'access_tok',
    refresh_token: 'rt_real_token',
    account_id: 'acct_official',
    oauth_provenance: {
      issuer: OPENAI_AUTH_BASE,
      client_id: CODEX_CLIENT_ID
    }
  });
});

test('buildOfficialAuthConfig rejects missing refresh_token', () => {
  assert.throws(() =>
    buildOfficialAuthConfig({
      id_token: 'a.b.c',
      access_token: 'x',
      refresh_token: ''
    })
  );
});

test('buildLegacySessionSnapshot never emits fake placeholder refresh_token', () => {
  const snapshot = buildLegacySessionSnapshot(
    {
      accessToken: 'web_access_token',
      expires: '2026-12-20T00:00:00.000Z',
      user: { id: 'u1', email: 'web@example.com' },
      account: { id: 'acc_web', planType: 'free' }
    },
    new Date('2026-12-06T00:00:00.000Z')
  );

  assert.equal(snapshot.auth_mode, 'chatgpt');
  assert.equal(snapshot.tokens.access_token, 'web_access_token');
  assert.equal(snapshot.tokens.refresh_token, '');
  assert.equal(snapshot.tokens.account_id, 'acc_web');
  assert.equal(JSON.stringify(snapshot).includes('placeholder'), false);

  const decodedId = decodeJwtPayload(snapshot.tokens.id_token);
  assert.equal(decodedId.email, 'web@example.com');
  assert.equal(decodedId['https://api.openai.com/auth'].chatgpt_account_id, 'acc_web');
});

test('sanitizePollIntervalMs handles string, numeric, and out-of-range intervals', () => {
  assert.equal(sanitizePollIntervalMs('5'), 5000);
  assert.equal(sanitizePollIntervalMs(1), 3000);
  assert.equal(sanitizePollIntervalMs(120), 30000);
  assert.equal(sanitizePollIntervalMs(undefined), 5000);
});

test('error classifiers distinguish unauthorized, forbidden, disabled, pending, and expired', () => {
  assert.equal(classifySessionHttpFailure(401).errorCode, 'UNAUTHORIZED');
  assert.equal(classifySessionHttpFailure(403).errorCode, 'FORBIDDEN');
  assert.equal(classifySessionHttpFailure(429).errorCode, 'RATE_LIMITED');
  assert.equal(classifyDeviceAuthFailure(404, 'usercode').errorCode, 'DEVICE_AUTH_DISABLED');
  assert.equal(classifyDeviceAuthFailure(403, 'poll').errorCode, 'PENDING');
  assert.equal(classifyDeviceAuthFailure(404, 'poll').errorCode, 'PENDING');
  assert.equal(classifyDeviceAuthFailure(410, 'poll').errorCode, 'EXPIRED');
  assert.ok(DEFAULT_AVATAR_DATA_URI.startsWith('data:image/svg+xml'));
});

test('extractWebSessionProfile falls back to accessToken JWT claims and chooses earliest expiry', () => {
  const accessExp = 1800000000;
  const accessToken = makeFakeJwt({
    exp: accessExp,
    'https://api.openai.com/profile': { email: 'jwt@example.com', name: 'JWT User' },
    'https://api.openai.com/auth': {
      chatgpt_account_id: 'acct_from_jwt',
      chatgpt_plan_type: 'Plus',
      chatgpt_user_id: 'user_from_jwt'
    }
  });

  const profile = extractWebSessionProfile({
    accessToken,
    expires: '2035-01-01T00:00:00.000Z'
  });

  assert.equal(profile.accountId, 'acct_from_jwt');
  assert.equal(profile.planType, 'plus');
  assert.equal(profile.userId, 'user_from_jwt');
  assert.equal(profile.email, 'jwt@example.com');
  assert.equal(profile.name, 'JWT User');
  assert.equal(profile.expiresAt, new Date(accessExp * 1000).toISOString());
  assert.equal(profile.hasRefreshToken, false);
});

test('buildLegacySessionSnapshot fills account_id and claims from accessToken JWT fallback', () => {
  const accessExp = 1810000000;
  const accessToken = makeFakeJwt({
    exp: accessExp,
    email: 'fallback@example.com',
    'https://api.openai.com/auth': {
      chatgpt_account_id: 'acct_jwt_only',
      chatgpt_plan_type: 'pro',
      chatgpt_user_id: 'uid_jwt'
    }
  });

  const snapshot = buildLegacySessionSnapshot(
    { accessToken },
    new Date('2026-12-06T00:00:00.000Z')
  );

  assert.equal(snapshot.tokens.account_id, 'acct_jwt_only');
  assert.equal(snapshot.tokens.refresh_token, '');
  const decoded = decodeJwtPayload(snapshot.tokens.id_token);
  assert.equal(decoded.email, 'fallback@example.com');
  assert.equal(decoded.exp, accessExp);
  assert.equal(decoded['https://api.openai.com/auth'].chatgpt_account_id, 'acct_jwt_only');
  assert.equal(decoded['https://api.openai.com/auth'].chatgpt_plan_type, 'pro');
});

test('utf8ToBase64 and buildAuthInstallCommand generate valid Windows and Unix commands', () => {
  const payload = JSON.stringify({ auth_mode: 'chatgpt', note: '中文测试' }, null, 2);
  const b64 = utf8ToBase64(payload);
  assert.equal(Buffer.from(b64, 'base64').toString('utf8'), payload);

  const winCmd = buildAuthInstallCommand(payload, 'windows');
  assert.ok(winCmd.includes("Join-Path $env:USERPROFILE '.codex'"));
  assert.ok(winCmd.includes(b64));

  const unixCmd = buildAuthInstallCommand(payload, 'unix');
  assert.ok(unixCmd.includes('~/.codex/auth.json'));
  assert.ok(unixCmd.includes(b64));

  assert.throws(() => buildAuthInstallCommand(''));
});
