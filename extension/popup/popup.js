// popup.js — Codex 认证助手弹窗交互与状态同步

import {
  DEFAULT_AVATAR_DATA_URI,
  DEVICE_VERIFY_URL,
  buildAuthInstallCommand,
  buildLegacySessionSnapshot,
  extractWebSessionProfile
} from '../lib/auth-core.js';

let webSession = null;
let webProfile = null;
let lastSessionResp = null;
let deviceAuthState = null;
let countdownInterval = null;
let toastTimer = null;

document.addEventListener('DOMContentLoaded', () => {
  bindEvents();
  watchStorageState();
  refreshAllStates();
});

function sendMessageAsync(message) {
  return new Promise((resolve) => {
    chrome.runtime.sendMessage(message, (response) => {
      if (chrome.runtime.lastError) {
        resolve({ success: false, errorMessage: chrome.runtime.lastError.message });
        return;
      }
      resolve(response || { success: false, errorMessage: '后台无响应' });
    });
  });
}

async function refreshAllStates() {
  showState('loading');

  const [sessionResp, deviceResp] = await Promise.all([
    sendMessageAsync({ action: 'fetch_session' }),
    sendMessageAsync({ action: 'get_device_auth_state' })
  ]);

  lastSessionResp = sessionResp;
  webSession = sessionResp.success ? sessionResp.data : null;
  webProfile = webSession ? extractWebSessionProfile(webSession) : null;
  deviceAuthState = deviceResp.success ? deviceResp.state : null;

  renderFromStates(sessionResp);
}

function watchStorageState() {
  if (!chrome.storage?.onChanged) return;
  chrome.storage.onChanged.addListener((changes, areaName) => {
    if (areaName !== 'session' || !changes.codex_device_auth_state) return;
    deviceAuthState = changes.codex_device_auth_state.newValue || null;
    renderFromStates();
  });
}

function showState(state) {
  const loadingEl = document.getElementById('state-loading');
  const unauthorizedEl = document.getElementById('state-unauthorized');
  const authorizedEl = document.getElementById('state-authorized');

  loadingEl.classList.remove('active');
  unauthorizedEl.classList.remove('active');
  authorizedEl.classList.remove('active');

  if (state !== 'authorized' && countdownInterval) {
    clearInterval(countdownInterval);
    countdownInterval = null;
  }

  if (state === 'loading') {
    loadingEl.classList.add('active');
  } else if (state === 'unauthorized') {
    unauthorizedEl.classList.add('active');
  } else if (state === 'authorized') {
    authorizedEl.classList.add('active');
  }
}

function renderFromStates(sessionResp = lastSessionResp) {
  const hasOfficialState =
    deviceAuthState &&
    (deviceAuthState.status === 'pending' ||
      deviceAuthState.status === 'authorized' ||
      deviceAuthState.status === 'error');

  if (!webSession && !hasOfficialState) {
    renderUnauthorizedState(sessionResp);
    showState('unauthorized');
    return;
  }

  renderAuthorizedHeader();
  renderWebSessionCard();
  renderDeviceAuthCard();

  showState('authorized');
}

function renderUnauthorizedState(sessionResp) {
  const titleEl = document.getElementById('unauth-title');
  const descEl = document.getElementById('unauth-desc');

  if (sessionResp && sessionResp.errorCode && sessionResp.errorCode !== 'UNAUTHORIZED') {
    titleEl.textContent = 'ChatGPT 会话检测异常';
    descEl.textContent = sessionResp.errorMessage || '检测登录状态失败，请检查网络或代理设置后重试。';
  } else {
    titleEl.textContent = '未检测到 ChatGPT 网页会话';
    descEl.textContent =
      '请先在当前浏览器登录 ChatGPT 网页版（支持邮箱/Google 登录，无需手机验证），随后返回点击重新检测即可直接导出供 Codex++ / Codex 使用的 auth.json。';
  }
}

function formatShortAccountId(accountId) {
  if (!accountId) return '未解析到';
  if (accountId.length <= 20) return accountId;
  return `${accountId.slice(0, 10)}…${accountId.slice(-6)}`;
}

function renderAuthorizedHeader() {
  const avatarEl = document.getElementById('user-avatar');
  const nameEl = document.getElementById('user-name');
  const emailEl = document.getElementById('user-email');
  const planEl = document.getElementById('badge-plan');
  const statusEl = document.getElementById('auth-mode-status');
  const accountIdEl = document.getElementById('account-id-status');
  const expiresEl = document.getElementById('token-expires');
  const countdownEl = document.getElementById('token-countdown');

  const isOfficialReady =
    deviceAuthState?.status === 'authorized' && Boolean(deviceAuthState?.authConfig);
  const oauthProfile = deviceAuthState?.profile || {};
  const user = webSession?.user || {};

  avatarEl.onerror = () => {
    avatarEl.onerror = null;
    avatarEl.src = DEFAULT_AVATAR_DATA_URI;
  };
  avatarEl.src = user.image || DEFAULT_AVATAR_DATA_URI;

  nameEl.textContent = user.name || webProfile?.name || oauthProfile.name || 'ChatGPT 用户';
  emailEl.textContent =
    webProfile?.email || oauthProfile.email || user.email || '已连接 ChatGPT 会话';

  const planRaw = webProfile?.planType || oauthProfile.planType || 'free';
  const planType = String(planRaw).toUpperCase();
  planEl.textContent = planType;
  planEl.className =
    planType === 'PLUS' || planType === 'PRO' || planType === 'TEAM'
      ? 'plan-badge plus'
      : 'plan-badge free';

  const activeAccountId =
    webProfile?.accountId || (isOfficialReady ? deviceAuthState?.authConfig?.tokens?.account_id : null);

  if (activeAccountId) {
    accountIdEl.textContent = formatShortAccountId(activeAccountId);
    accountIdEl.title = activeAccountId;
    accountIdEl.className = 'detail-value mono-value text-glow-green';
  } else {
    accountIdEl.textContent = '未解析到（请刷新网页）';
    accountIdEl.title = '';
    accountIdEl.className = 'detail-value mono-value text-warning';
  }

  if (webSession && isOfficialReady) {
    statusEl.textContent = '网页会话 + 官方 OAuth 均就绪';
    statusEl.className = 'detail-value text-glow-success';
  } else if (webSession) {
    statusEl.textContent = activeAccountId
      ? '网页会话就绪（免手机验证 · Codex++）'
      : '网页会话缺少 account_id';
    statusEl.className = activeAccountId ? 'detail-value text-glow-success' : 'detail-value text-warning';
  } else if (isOfficialReady) {
    statusEl.textContent = '官方 OAuth 已授权（可自动刷新）';
    statusEl.className = 'detail-value text-glow-success';
  } else {
    statusEl.textContent = '等待官方设备码确认';
    statusEl.className = 'detail-value text-warning';
  }

  const expiresRaw = isOfficialReady && !webSession ? oauthProfile.expiresAt : webProfile?.expiresAt;
  if (expiresRaw) {
    const expiresTime = new Date(expiresRaw);
    expiresEl.textContent = formatLocalDate(expiresTime);
    startCountdown(expiresTime);
  } else {
    if (countdownInterval) clearInterval(countdownInterval);
    expiresEl.textContent = isOfficialReady ? '由 refresh_token 自动续期' : '未读取到过期时间';
    countdownEl.textContent = isOfficialReady ? '长期可刷新' : '未知';
    countdownEl.className = 'detail-value text-glow-green';
  }
}

function renderWebSessionCard() {
  const readyView = document.getElementById('web-session-ready-view');
  const missingView = document.getElementById('web-session-missing-view');
  const stateTag = document.getElementById('web-state-tag');
  const warningBanner = document.getElementById('web-warning-banner');

  if (!webSession) {
    readyView.hidden = true;
    missingView.hidden = false;
    stateTag.textContent = '未检测到网页态';
    warningBanner.hidden = true;
    warningBanner.textContent = '';
    return;
  }

  readyView.hidden = false;
  missingView.hidden = true;
  stateTag.textContent = webProfile?.accountId ? '推荐 · Codex++' : '需确认工作区';

  if (!webProfile?.accountId) {
    warningBanner.textContent =
      '当前会话暂未解析出 account_id，请打开 chatgpt.com 刷新页面并确认已选中账号工作区后再点“刷新网页会话”，否则 Codex++ 可能卡在加载页。';
    warningBanner.hidden = false;
  } else {
    warningBanner.hidden = true;
    warningBanner.textContent = '';
  }
}

function renderDeviceAuthCard() {
  const deviceCard = document.getElementById('oauth-device-card');
  const idleView = document.getElementById('oauth-idle-view');
  const pendingView = document.getElementById('oauth-pending-view');
  const authorizedView = document.getElementById('oauth-authorized-view');
  const errorBanner = document.getElementById('oauth-error-banner');
  const subtag = document.getElementById('oauth-state-tag');
  const userCodeEl = document.getElementById('device-user-code');

  const status = deviceAuthState?.status || 'idle';

  idleView.hidden = status !== 'idle' && status !== 'error';
  pendingView.hidden = status !== 'pending';
  authorizedView.hidden = status !== 'authorized';

  if (status === 'pending' || status === 'authorized' || status === 'error') {
    deviceCard.open = true;
  }

  if (status === 'error' && deviceAuthState?.errorMessage) {
    errorBanner.textContent = deviceAuthState.errorMessage;
    errorBanner.hidden = false;
  } else {
    errorBanner.hidden = true;
    errorBanner.textContent = '';
  }

  if (status === 'pending') {
    subtag.textContent = '等待确认';
    userCodeEl.textContent = deviceAuthState.userCode || '----';
  } else if (status === 'authorized') {
    subtag.textContent = '已就绪';
  } else if (status === 'error') {
    subtag.textContent = '需重试';
  } else {
    subtag.textContent = '需官网验证';
  }
}

function getPreferredJsonString() {
  if (webSession) {
    return JSON.stringify(buildLegacySessionSnapshot(webSession), null, 2);
  }
  if (deviceAuthState?.status === 'authorized' && deviceAuthState?.authConfig) {
    return JSON.stringify(deviceAuthState.authConfig, null, 2);
  }
  return null;
}

function openChatGPTLoginTab() {
  chrome.tabs.create({ url: 'https://chatgpt.com/' });
  window.close();
}

function bindEvents() {
  document.getElementById('btn-login').addEventListener('click', openChatGPTLoginTab);
  document.getElementById('btn-web-goto-login').addEventListener('click', openChatGPTLoginTab);

  document.getElementById('btn-retry-session').addEventListener('click', refreshAllStates);
  document.getElementById('btn-web-retry').addEventListener('click', refreshAllStates);
  document.getElementById('btn-refresh-session').addEventListener('click', refreshAllStates);

  document.getElementById('btn-direct-device-auth').addEventListener('click', () => {
    handleStartDeviceAuth();
  });

  document.getElementById('btn-start-device-auth').addEventListener('click', () => {
    handleStartDeviceAuth();
  });

  document.getElementById('btn-copy-user-code').addEventListener('click', () => {
    if (!deviceAuthState?.userCode) return;
    copyToClipboard(deviceAuthState.userCode, '已复制设备授权码');
  });

  document.getElementById('btn-open-device-page').addEventListener('click', async () => {
    if (deviceAuthState?.userCode) {
      try {
        await navigator.clipboard.writeText(deviceAuthState.userCode);
      } catch {
        // 忽略剪贴板权限拒绝，仍打开验证页
      }
    }
    chrome.tabs.create({ url: deviceAuthState?.verificationUrl || DEVICE_VERIFY_URL, active: true });
  });

  document.getElementById('btn-cancel-device-auth').addEventListener('click', async () => {
    const resp = await sendMessageAsync({ action: 'clear_device_auth' });
    if (resp.success) {
      deviceAuthState = resp.state;
      renderFromStates();
      showToast('已取消当前设备授权');
    }
  });

  document.getElementById('btn-download-official').addEventListener('click', () => {
    if (!deviceAuthState?.authConfig) return;
    downloadAuthJsonContent(JSON.stringify(deviceAuthState.authConfig, null, 2));
  });

  document.getElementById('btn-copy-official').addEventListener('click', () => {
    if (!deviceAuthState?.authConfig) return;
    copyToClipboard(
      JSON.stringify(deviceAuthState.authConfig, null, 2),
      '已复制官方 auth.json 内容'
    );
  });

  document.getElementById('btn-clear-official').addEventListener('click', async () => {
    const resp = await sendMessageAsync({ action: 'clear_device_auth' });
    if (resp.success) {
      deviceAuthState = resp.state;
      refreshAllStates();
      showToast('已清除本地暂存凭据');
    }
  });

  document.getElementById('btn-download-legacy').addEventListener('click', () => {
    if (!webSession) return;
    const snapshot = buildLegacySessionSnapshot(webSession);
    downloadAuthJsonContent(JSON.stringify(snapshot, null, 2));
  });

  document.getElementById('btn-copy-legacy').addEventListener('click', () => {
    if (!webSession) return;
    const snapshot = buildLegacySessionSnapshot(webSession);
    copyToClipboard(JSON.stringify(snapshot, null, 2), '已复制 auth.json 内容（可直接导入 Codex++）');
  });

  document.getElementById('btn-copy-win-cmd').addEventListener('click', () => {
    const jsonContent = getPreferredJsonString();
    if (!jsonContent) {
      showToast('❌ 暂无可导出的会话，请先登录 ChatGPT');
      return;
    }
    const cmd = buildAuthInstallCommand(jsonContent, 'windows');
    copyToClipboard(cmd, '已复制 PowerShell 命令，粘贴执行即直写 .codex\\auth.json');
  });

  document.getElementById('btn-copy-unix-cmd').addEventListener('click', () => {
    const jsonContent = getPreferredJsonString();
    if (!jsonContent) {
      showToast('❌ 暂无可导出的会话，请先登录 ChatGPT');
      return;
    }
    const cmd = buildAuthInstallCommand(jsonContent, 'unix');
    copyToClipboard(cmd, '已复制终端命令，执行即直写 ~/.codex/auth.json');
  });

  document.querySelectorAll('.copyable-path').forEach((el) => {
    el.addEventListener('click', () => {
      const text = el.getAttribute('data-copy');
      if (text) {
        copyToClipboard(text, `已复制路径：${text}`);
      }
    });
  });
}

async function handleStartDeviceAuth() {
  const startBtn = document.getElementById('btn-start-device-auth');
  const startText = document.getElementById('btn-start-device-text');
  const directBtn = document.getElementById('btn-direct-device-auth');

  if (startBtn) startBtn.disabled = true;
  if (directBtn) directBtn.disabled = true;
  if (startText) startText.textContent = '正在申请授权码...';

  try {
    const resp = await sendMessageAsync({ action: 'start_device_auth' });
    if (!resp.success) {
      showToast(`❌ ${resp.errorMessage || '申请设备授权码失败'}`);
      return;
    }
    deviceAuthState = resp.state;
    renderFromStates();
    if (deviceAuthState?.status === 'pending' && deviceAuthState.userCode) {
      copyToClipboard(deviceAuthState.userCode, `授权码 ${deviceAuthState.userCode} 已复制，请打开官网确认`);
    }
  } finally {
    if (startBtn) startBtn.disabled = false;
    if (directBtn) directBtn.disabled = false;
    if (startText) startText.textContent = '生成官方设备授权码';
  }
}

/**
 * 优先使用 Blob URL 在本地直接触发 chrome.downloads.download，避免超长 data URL 在部分浏览器中被重命名为 "下载.custom"；
 * 若遇到异常或中途中断，自动回退到 background Service Worker 的 data URL 下载通道。
 */
function downloadAuthJsonContent(jsonContent) {
  let blobUrl = null;
  try {
    const blob = new Blob([jsonContent], { type: 'application/json;charset=utf-8' });
    blobUrl = URL.createObjectURL(blob);
  } catch {
    blobUrl = null;
  }

  const revokeLater = (delayMs = 8000) => {
    if (!blobUrl) return;
    const urlToRevoke = blobUrl;
    blobUrl = null;
    setTimeout(() => URL.revokeObjectURL(urlToRevoke), delayMs);
  };

  const fallbackViaBackground = () => {
    revokeLater(1000);
    chrome.runtime.sendMessage(
      {
        action: 'download_auth_json',
        jsonContent
      },
      (response) => {
        if (!chrome.runtime.lastError && response && response.success) {
          showToast('auth.json 已开始下载（如被重命名请改名或点复制命令）');
        } else {
          showToast('❌ 下载失败，请点击“复制 JSON 内容”或写入命令');
        }
      }
    );
  };

  if (blobUrl && chrome.downloads?.download) {
    chrome.downloads.download(
      {
        url: blobUrl,
        filename: 'auth.json',
        conflictAction: 'overwrite',
        saveAs: false
      },
      (downloadId) => {
        if (chrome.runtime.lastError || typeof downloadId !== 'number') {
          fallbackViaBackground();
          return;
        }
        if (chrome.downloads.onChanged) {
          const onChanged = (delta) => {
            if (delta.id !== downloadId || !delta.state) return;
            if (delta.state.current === 'complete') {
              chrome.downloads.onChanged.removeListener(onChanged);
              revokeLater(500);
            } else if (delta.state.current === 'interrupted') {
              chrome.downloads.onChanged.removeListener(onChanged);
              fallbackViaBackground();
            }
          };
          chrome.downloads.onChanged.addListener(onChanged);
          setTimeout(() => {
            chrome.downloads.onChanged.removeListener(onChanged);
            revokeLater(0);
          }, 15000);
        } else {
          revokeLater(8000);
        }
        showToast('auth.json 已开始下载');
      }
    );
    return;
  }

  fallbackViaBackground();
}

function startCountdown(expiresTime) {
  if (countdownInterval) clearInterval(countdownInterval);
  const countdownEl = document.getElementById('token-countdown');

  function update() {
    const diff = expiresTime.getTime() - Date.now();
    if (diff <= 0) {
      countdownEl.textContent = '已过期（请刷新）';
      countdownEl.className = 'detail-value text-danger';
      clearInterval(countdownInterval);
      return;
    }

    const days = Math.floor(diff / (1000 * 60 * 60 * 24));
    const hours = Math.floor((diff % (1000 * 60 * 60 * 24)) / (1000 * 60 * 60));
    const minutes = Math.floor((diff % (1000 * 60 * 60)) / (1000 * 60));
    const seconds = Math.floor((diff % (1000 * 60)) / 1000);

    let displayStr = '';
    if (days > 0) displayStr += `${days}天`;
    if (hours > 0 || days > 0) displayStr += `${hours}时`;
    displayStr += `${minutes}分${seconds}秒`;

    countdownEl.textContent = displayStr;
    countdownEl.className = 'detail-value text-glow-green';
  }

  update();
  countdownInterval = setInterval(update, 1000);
}

function formatLocalDate(date) {
  const pad = (num) => String(num).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function copyToClipboard(text, successMsg) {
  navigator.clipboard
    .writeText(text)
    .then(() => {
      showToast(successMsg);
    })
    .catch(() => {
      showToast('❌ 复制失败，请检查剪贴板权限');
    });
}

function showToast(message) {
  const toast = document.getElementById('toast');
  const toastMsg = document.getElementById('toast-message');
  toastMsg.textContent = message;
  toast.classList.add('show');

  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    toast.classList.remove('show');
  }, 2400);
}
