// background.js — Manifest V3 Service Worker
// 负责 ChatGPT 网页会话状态检测、官方 Device Code OAuth 授权状态机与安全下载调度

import {
  CHATGPT_SESSION_URL,
  CODEX_CLIENT_ID,
  DEVICE_AUTH_TIMEOUT_MS,
  DEVICE_REDIRECT_URI,
  DEVICE_TOKEN_POLL_URL,
  DEVICE_USERCODE_URL,
  DEVICE_VERIFY_URL,
  OAUTH_TOKEN_URL,
  buildOfficialAuthConfig,
  classifyDeviceAuthFailure,
  classifySessionHttpFailure,
  extractIdTokenProfile,
  sanitizePollIntervalMs
} from './lib/auth-core.js';

const DEVICE_AUTH_STORAGE_KEY = 'codex_device_auth_state';
const POLL_ALARM_NAME = 'codex-device-auth-watchdog';

let activePollToken = 0;
let pollAbortController = null;
let currentPollLoopPromise = null;

function createInitialDeviceAuthState() {
  return {
    status: 'idle',
    userCode: null,
    deviceAuthId: null,
    verificationUrl: DEVICE_VERIFY_URL,
    intervalMs: 5000,
    startedAt: null,
    expiresAt: null,
    authConfig: null,
    profile: null,
    errorCode: null,
    errorMessage: null,
    updatedAt: Date.now()
  };
}

async function getDeviceAuthState() {
  const result = await chrome.storage.session.get(DEVICE_AUTH_STORAGE_KEY);
  return result[DEVICE_AUTH_STORAGE_KEY] || createInitialDeviceAuthState();
}

async function setDeviceAuthState(patch) {
  const prev = await getDeviceAuthState();
  const next = {
    ...prev,
    ...patch,
    updatedAt: Date.now()
  };
  await chrome.storage.session.set({ [DEVICE_AUTH_STORAGE_KEY]: next });
  return next;
}

async function stopActivePolling() {
  activePollToken += 1;
  if (pollAbortController) {
    pollAbortController.abort();
    pollAbortController = null;
  }
  if (currentPollLoopPromise) {
    try {
      await currentPollLoopPromise;
    } catch {
      // 忽略中止异常
    }
  }
}

async function clearDeviceAuthState() {
  await stopActivePolling();
  await chrome.alarms.clear(POLL_ALARM_NAME);
  const initial = createInitialDeviceAuthState();
  await chrome.storage.session.set({ [DEVICE_AUTH_STORAGE_KEY]: initial });
  return initial;
}

function sleep(ms, signal) {
  return new Promise((resolve) => {
    if (signal?.aborted) {
      resolve();
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    function onAbort() {
      clearTimeout(timer);
      resolve();
    }
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

/**
 * 发起官方 OAuth Device Code 申请（对应 codex login --device-auth）
 */
async function startDeviceAuthFlow() {
  await stopActivePolling();
  await chrome.alarms.clear(POLL_ALARM_NAME);

  let response;
  try {
    response = await fetch(DEVICE_USERCODE_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json'
      },
      body: JSON.stringify({ client_id: CODEX_CLIENT_ID })
    });
  } catch (error) {
    throw new Error(`无法连接 auth.openai.com：${error.message || '网络请求失败'}`);
  }

  if (!response.ok) {
    const failure = classifyDeviceAuthFailure(response.status, 'usercode');
    return setDeviceAuthState({
      ...createInitialDeviceAuthState(),
      status: 'error',
      errorCode: failure.errorCode,
      errorMessage: failure.errorMessage
    });
  }

  const payload = await response.json();
  const userCode = payload.user_code || payload.usercode;
  const deviceAuthId = payload.device_auth_id;
  if (!userCode || !deviceAuthId) {
    throw new Error('设备授权接口未返回有效的 user_code 或 device_auth_id');
  }

  const now = Date.now();
  const intervalMs = sanitizePollIntervalMs(payload.interval);
  const pendingState = await setDeviceAuthState({
    status: 'pending',
    userCode,
    deviceAuthId,
    verificationUrl: DEVICE_VERIFY_URL,
    intervalMs,
    startedAt: now,
    expiresAt: now + DEVICE_AUTH_TIMEOUT_MS,
    authConfig: null,
    profile: null,
    errorCode: null,
    errorMessage: null
  });

  // 兜底 Alarm：防止用户停留验证页面超过 30s 时 Service Worker 被浏览器挂起而中断轮询
  await chrome.alarms.create(POLL_ALARM_NAME, { periodInMinutes: 0.5 });
  ensurePollingLoop();

  return pendingState;
}

/**
 * 执行单次 Device Code 状态检查，并在授权完成时换取正式 OAuth Tokens
 */
async function checkDeviceAuthOnce(state, signal) {
  if (!state || state.status !== 'pending' || !state.deviceAuthId || !state.userCode) {
    return state;
  }

  if (state.expiresAt && Date.now() >= state.expiresAt) {
    await chrome.alarms.clear(POLL_ALARM_NAME);
    return setDeviceAuthState({
      status: 'error',
      errorCode: 'TIMEOUT',
      errorMessage: '设备授权等待已超时（15 分钟），请重新生成授权码。'
    });
  }

  let pollResp;
  try {
    pollResp = await fetch(DEVICE_TOKEN_POLL_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json'
      },
      body: JSON.stringify({
        device_auth_id: state.deviceAuthId,
        user_code: state.userCode
      }),
      signal
    });
  } catch (error) {
    if (error?.name === 'AbortError' || signal?.aborted) {
      return state;
    }
    // 短暂网络波动时不立刻终止，交由下轮重试
    return state;
  }

  if (!pollResp.ok) {
    const classified = classifyDeviceAuthFailure(pollResp.status, 'poll');
    if (classified.errorCode === 'PENDING') {
      return state;
    }
    await chrome.alarms.clear(POLL_ALARM_NAME);
    return setDeviceAuthState({
      status: 'error',
      errorCode: classified.errorCode,
      errorMessage: classified.errorMessage
    });
  }

  const codePayload = await pollResp.json();
  const authorizationCode = codePayload.authorization_code;
  const codeVerifier = codePayload.code_verifier;
  if (!authorizationCode || !codeVerifier) {
    await chrome.alarms.clear(POLL_ALARM_NAME);
    return setDeviceAuthState({
      status: 'error',
      errorCode: 'OAUTH_ERROR',
      errorMessage: '设备授权返回缺少 authorization_code 或 code_verifier。'
    });
  }

  const formBody = new URLSearchParams({
    grant_type: 'authorization_code',
    client_id: CODEX_CLIENT_ID,
    code: authorizationCode,
    redirect_uri: DEVICE_REDIRECT_URI,
    code_verifier: codeVerifier
  });

  let tokenResp;
  try {
    tokenResp = await fetch(OAUTH_TOKEN_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        Accept: 'application/json'
      },
      body: formBody.toString(),
      signal
    });
  } catch (error) {
    if (error?.name === 'AbortError' || signal?.aborted) {
      return state;
    }
    await chrome.alarms.clear(POLL_ALARM_NAME);
    return setDeviceAuthState({
      status: 'error',
      errorCode: 'NETWORK_ERROR',
      errorMessage: `兑换 OAuth Token 时网络异常：${error.message || '请求失败'}`
    });
  }

  if (!tokenResp.ok) {
    let detail = '';
    try {
      detail = await tokenResp.text();
    } catch {
      detail = '';
    }
    await chrome.alarms.clear(POLL_ALARM_NAME);
    const classified = classifyDeviceAuthFailure(tokenResp.status, 'token');
    return setDeviceAuthState({
      status: 'error',
      errorCode: classified.errorCode,
      errorMessage: detail ? `${classified.errorMessage} (${detail.slice(0, 140)})` : classified.errorMessage
    });
  }

  const tokenData = await tokenResp.json();
  try {
    const authConfig = buildOfficialAuthConfig(tokenData);
    const profile = extractIdTokenProfile(tokenData.id_token, tokenData.access_token);
    await chrome.alarms.clear(POLL_ALARM_NAME);
    return setDeviceAuthState({
      status: 'authorized',
      authConfig,
      profile,
      errorCode: null,
      errorMessage: null
    });
  } catch (error) {
    await chrome.alarms.clear(POLL_ALARM_NAME);
    return setDeviceAuthState({
      status: 'error',
      errorCode: 'INVALID_TOKENS',
      errorMessage: error.message || '解析官方 OAuth Token 失败。'
    });
  }
}

function ensurePollingLoop() {
  if (currentPollLoopPromise) {
    return currentPollLoopPromise;
  }

  const myToken = ++activePollToken;
  const controller = new AbortController();
  pollAbortController = controller;

  currentPollLoopPromise = (async () => {
    try {
      while (myToken === activePollToken && !controller.signal.aborted) {
        const current = await getDeviceAuthState();
        if (current.status !== 'pending') {
          break;
        }
        const updated = await checkDeviceAuthOnce(current, controller.signal);
        if (updated.status !== 'pending' || myToken !== activePollToken || controller.signal.aborted) {
          break;
        }
        await sleep(updated.intervalMs || 5000, controller.signal);
      }
    } finally {
      if (pollAbortController === controller) {
        pollAbortController = null;
      }
      currentPollLoopPromise = null;
    }
  })();

  return currentPollLoopPromise;
}

/**
 * 跨域请求 ChatGPT 网页会话状态
 */
async function fetchChatGPTSession() {
  let response;
  try {
    response = await fetch(CHATGPT_SESSION_URL, {
      method: 'GET',
      credentials: 'include',
      cache: 'no-store',
      headers: {
        'Cache-Control': 'no-cache',
        Pragma: 'no-cache'
      }
    });
  } catch (error) {
    return {
      success: false,
      errorCode: 'NETWORK_ERROR',
      errorMessage: `无法连接到 chatgpt.com：${error.message || '请检查网络或代理设置'}`
    };
  }

  if (!response.ok) {
    const failure = classifySessionHttpFailure(response.status);
    return {
      success: false,
      errorCode: failure.errorCode,
      errorMessage: failure.errorMessage
    };
  }

  let data;
  try {
    data = await response.json();
  } catch {
    return {
      success: false,
      errorCode: 'PARSE_ERROR',
      errorMessage: 'ChatGPT 会话接口返回了非 JSON 响应（可能被安全验证页拦截），请先打开 chatgpt.com 确认页面可正常访问。'
    };
  }

  if (!data || !data.accessToken) {
    return {
      success: false,
      errorCode: 'UNAUTHORIZED',
      errorMessage: '未检测到 ChatGPT 网页登录，请先前往 chatgpt.com 登录账号。'
    };
  }

  return { success: true, data };
}

chrome.alarms.onAlarm.addListener(async (alarm) => {
  if (alarm.name !== POLL_ALARM_NAME) return;
  const state = await getDeviceAuthState();
  if (state.status === 'pending') {
    ensurePollingLoop();
  } else {
    await chrome.alarms.clear(POLL_ALARM_NAME);
  }
});

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (!message || !message.action) return false;

  if (message.action === 'fetch_session') {
    fetchChatGPTSession()
      .then((result) => sendResponse(result))
      .catch((error) => {
        sendResponse({
          success: false,
          errorCode: 'UNKNOWN',
          errorMessage: error.message || '读取会话失败'
        });
      });
    return true;
  }

  if (message.action === 'start_device_auth') {
    startDeviceAuthFlow()
      .then((state) => sendResponse({ success: true, state }))
      .catch((error) => {
        sendResponse({
          success: false,
          errorMessage: error.message || '启动官方设备授权失败'
        });
      });
    return true;
  }

  if (message.action === 'get_device_auth_state') {
    getDeviceAuthState()
      .then((state) => {
        if (state.status === 'pending') {
          ensurePollingLoop();
        }
        sendResponse({ success: true, state });
      })
      .catch((error) => {
        sendResponse({ success: false, errorMessage: error.message });
      });
    return true;
  }

  if (message.action === 'clear_device_auth') {
    clearDeviceAuthState()
      .then((state) => sendResponse({ success: true, state }))
      .catch((error) => {
        sendResponse({ success: false, errorMessage: error.message });
      });
    return true;
  }

  if (message.action === 'download_auth_json') {
    const targetUrl =
      message.blobUrl ||
      'data:application/json;charset=utf-8,' + encodeURIComponent(message.jsonContent || '');
    chrome.downloads.download(
      {
        url: targetUrl,
        filename: 'auth.json',
        conflictAction: 'overwrite',
        saveAs: Boolean(message.saveAs)
      },
      (downloadId) => {
        if (chrome.runtime.lastError) {
          sendResponse({ success: false, error: chrome.runtime.lastError.message });
        } else {
          sendResponse({ success: true, downloadId });
        }
      }
    );
    return true;
  }

  return false;
});
