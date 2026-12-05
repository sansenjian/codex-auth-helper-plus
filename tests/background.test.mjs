import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  DEVICE_TOKEN_POLL_URL,
  DEVICE_USERCODE_URL,
  OAUTH_TOKEN_URL,
  base64UrlEncodeJson
} from '../extension/lib/auth-core.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');
const extensionRoot = path.join(repoRoot, 'extension');

function createFakeChromeEnvironment() {
  const sessionStore = new Map();
  const messageListeners = [];
  const alarmListeners = [];
  const alarms = new Map();

  globalThis.chrome = {
    runtime: {
      lastError: null,
      onMessage: {
        addListener(fn) {
          messageListeners.push(fn);
        }
      }
    },
    storage: {
      session: {
        async get(key) {
          return { [key]: sessionStore.get(key) };
        },
        async set(obj) {
          for (const [k, v] of Object.entries(obj)) {
            sessionStore.set(k, structuredClone(v));
          }
        }
      }
    },
    alarms: {
      async create(name, info) {
        alarms.set(name, info);
      },
      async clear(name) {
        alarms.delete(name);
      },
      onAlarm: {
        addListener(fn) {
          alarmListeners.push(fn);
        }
      }
    },
    downloads: {
      download(_opts, cb) {
        cb(1);
      }
    }
  };

  function dispatchMessage(message) {
    return new Promise((resolve) => {
      for (const listener of messageListeners) {
        const handled = listener(message, {}, resolve);
        if (handled) return;
      }
      resolve(null);
    });
  }

  return { sessionStore, alarms, dispatchMessage };
}

test('manifest.json and extension assets are valid, consistent, and free of external avatar or placeholder', () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(extensionRoot, 'manifest.json'), 'utf8'));
  assert.equal(manifest.manifest_version, 3);
  assert.equal(manifest.version, '1.3.0');
  assert.ok(manifest.permissions.includes('downloads'));
  assert.ok(manifest.permissions.includes('storage'));
  assert.ok(manifest.permissions.includes('alarms'));
  assert.ok(manifest.host_permissions.includes('https://chatgpt.com/*'));
  assert.ok(manifest.host_permissions.includes('https://auth.openai.com/*'));

  const filesToCheck = [
    manifest.action.default_popup,
    manifest.background.service_worker,
    ...Object.values(manifest.icons)
  ];
  for (const relPath of filesToCheck) {
    assert.ok(fs.existsSync(path.join(extensionRoot, relPath)), `Missing manifest asset: ${relPath}`);
  }

  const popupHtml = fs.readFileSync(path.join(extensionRoot, 'popup/popup.html'), 'utf8');
  assert.ok(popupHtml.includes('v1.3.0'));

  const popupJs = fs.readFileSync(path.join(extensionRoot, 'popup/popup.js'), 'utf8');
  assert.equal(popupJs.includes('googleusercontent.com'), false);
  assert.equal(popupJs.includes('unescape('), false);

  for (const requiredHtmlId of ['web-session-card', 'oauth-device-card']) {
    assert.ok(popupHtml.includes(`id="${requiredHtmlId}"`), `Missing id in popup.html: ${requiredHtmlId}`);
  }

  for (const requiredId of [
    'web-session-ready-view',
    'web-session-missing-view',
    'oauth-device-card',
    'account-id-status',
    'web-warning-banner',
    'btn-download-legacy',
    'btn-copy-legacy',
    'btn-copy-win-cmd',
    'btn-copy-unix-cmd',
    'btn-refresh-session'
  ]) {
    assert.ok(popupHtml.includes(`id="${requiredId}"`), `Missing id in popup.html: ${requiredId}`);
    assert.ok(popupJs.includes(requiredId), `Missing reference in popup.js: ${requiredId}`);
  }

  for (const match of popupJs.matchAll(/document\.getElementById\('([^']+)'\)/g)) {
    const domId = match[1];
    assert.ok(popupHtml.includes(`id="${domId}"`), `popup.js references missing popup.html id: ${domId}`);
  }

  const authCoreJs = fs.readFileSync(path.join(extensionRoot, 'lib/auth-core.js'), 'utf8');
  assert.equal(authCoreJs.includes('"placeholder"'), false);

  const popupCss = fs.readFileSync(path.join(extensionRoot, 'popup/popup.css'), 'utf8');
  const definedVars = new Set([...popupCss.matchAll(/--([a-zA-Z0-9-]+)\s*:/g)].map((m) => m[1]));
  for (const match of popupCss.matchAll(/var\(--([a-zA-Z0-9-]+)\)/g)) {
    assert.ok(definedVars.has(match[1]), `Undefined CSS variable: --${match[1]}`);
  }

  assert.ok(fs.existsSync(path.join(repoRoot, 'LICENSE')));
  assert.ok(fs.existsSync(path.join(repoRoot, 'README.en.md')));
});

test('background service worker handles fetch_session, device auth polling, and error branches', async () => {
  const env = createFakeChromeEnvironment();
  let pollCount = 0;
  let sessionMode = '403';
  let usercodeMode = 'ok';

  const fakeIdToken =
    `${base64UrlEncodeJson({ alg: 'RS256', typ: 'JWT' })}.` +
    `${base64UrlEncodeJson({
      email: 'oauth@example.com',
      exp: 1900000000,
      'https://api.openai.com/auth': {
        chatgpt_account_id: 'acc_oauth',
        chatgpt_plan_type: 'plus',
        chatgpt_user_id: 'u_oauth'
      }
    })}.sig`;

  globalThis.fetch = async (url) => {
    if (url.includes('/api/auth/session')) {
      if (sessionMode === '403') {
        return new Response('Forbidden', { status: 403 });
      }
      if (sessionMode === '200') {
        return new Response(
          JSON.stringify({
            accessToken: 'web_tok',
            expires: '2026-12-20T00:00:00.000Z',
            user: { id: 'u1', email: 'web@example.com' },
            account: { id: 'acc1', planType: 'plus' }
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response('{}', { status: 401 });
    }
    if (url === DEVICE_USERCODE_URL) {
      if (usercodeMode === '404') {
        return new Response('Not Found', { status: 404 });
      }
      return new Response(
        JSON.stringify({
          device_auth_id: 'dev_123',
          user_code: 'ABCD-EFGH',
          interval: '3'
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    if (url === DEVICE_TOKEN_POLL_URL) {
      pollCount += 1;
      if (pollCount === 1) {
        return new Response('pending', { status: 403 });
      }
      return new Response(
        JSON.stringify({
          authorization_code: 'auth_code_xyz',
          code_challenge: 'chal',
          code_verifier: 'verifier_xyz'
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    if (url === OAUTH_TOKEN_URL) {
      return new Response(
        JSON.stringify({
          id_token: fakeIdToken,
          access_token: 'real_access',
          refresh_token: 'rt_real_refresh'
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    throw new Error(`Unexpected fetch URL: ${url}`);
  };

  await import('../extension/background.js');

  const session403 = await env.dispatchMessage({ action: 'fetch_session' });
  assert.equal(session403.success, false);
  assert.equal(session403.errorCode, 'FORBIDDEN');

  sessionMode = '200';
  const session200 = await env.dispatchMessage({ action: 'fetch_session' });
  assert.equal(session200.success, true);
  assert.equal(session200.data.user.email, 'web@example.com');

  usercodeMode = '404';
  const disabledRes = await env.dispatchMessage({ action: 'start_device_auth' });
  assert.equal(disabledRes.success, true);
  assert.equal(disabledRes.state.status, 'error');
  assert.equal(disabledRes.state.errorCode, 'DEVICE_AUTH_DISABLED');

  usercodeMode = 'ok';
  const startRes = await env.dispatchMessage({ action: 'start_device_auth' });
  assert.equal(startRes.success, true);
  assert.equal(startRes.state.status, 'pending');
  assert.equal(startRes.state.userCode, 'ABCD-EFGH');

  await new Promise((r) => setTimeout(r, 3400));

  const stateRes = await env.dispatchMessage({ action: 'get_device_auth_state' });
  assert.equal(stateRes.success, true);
  assert.equal(stateRes.state.status, 'authorized');
  assert.equal(stateRes.state.authConfig.tokens.refresh_token, 'rt_real_refresh');
  assert.equal(stateRes.state.authConfig.tokens.account_id, 'acc_oauth');
  assert.equal(stateRes.state.profile.email, 'oauth@example.com');

  const clearRes = await env.dispatchMessage({ action: 'clear_device_auth' });
  assert.equal(clearRes.success, true);
  assert.equal(clearRes.state.status, 'idle');
  assert.equal(clearRes.state.authConfig, null);
});
