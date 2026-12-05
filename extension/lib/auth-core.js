// auth-core.js — Codex 认证核心纯逻辑（与浏览器 DOM / Chrome API 解耦，便于扩展复用与单元测试）

export const CODEX_CLIENT_ID = 'app_EMoamEEZ73f0CkXaXp7hrann';
export const OPENAI_AUTH_BASE = 'https://auth.openai.com';
export const CHATGPT_SESSION_URL = 'https://chatgpt.com/api/auth/session';
export const DEVICE_VERIFY_URL = `${OPENAI_AUTH_BASE}/codex/device`;
export const DEVICE_USERCODE_URL = `${OPENAI_AUTH_BASE}/api/accounts/deviceauth/usercode`;
export const DEVICE_TOKEN_POLL_URL = `${OPENAI_AUTH_BASE}/api/accounts/deviceauth/token`;
export const OAUTH_TOKEN_URL = `${OPENAI_AUTH_BASE}/oauth/token`;
export const DEVICE_REDIRECT_URI = `${OPENAI_AUTH_BASE}/deviceauth/callback`;
export const DEVICE_AUTH_TIMEOUT_MS = 15 * 60 * 1000;

export const DEFAULT_AVATAR_DATA_URI =
  'data:image/svg+xml;utf8,' +
  encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" fill="none">' +
      '<rect width="64" height="64" rx="32" fill="#0d221b"/>' +
      '<circle cx="32" cy="24" r="11" fill="#34d399"/>' +
      '<path d="M14 54c2.8-9.5 10-14 18-14s15.2 4.5 18 14" fill="#10b981"/>' +
      '</svg>'
  );

/**
 * 将 UTF-8 字符串编码为标准 Base64
 * @param {string} str
 * @returns {string}
 */
export function utf8ToBase64(str) {
  const bytes = new TextEncoder().encode(str);
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

/**
 * 将 UTF-8 字符串编码为无填充 Base64URL
 * @param {string} str
 * @returns {string}
 */
export function base64UrlEncodeString(str) {
  return utf8ToBase64(str).replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
}

/**
 * 将 JSON 对象编码为无填充 Base64URL
 * @param {unknown} obj
 * @returns {string}
 */
export function base64UrlEncodeJson(obj) {
  return base64UrlEncodeString(JSON.stringify(obj));
}

/**
 * 安全解码 JWT Payload（Base64URL -> UTF-8 JSON）
 * @param {string} jwt
 * @returns {Record<string, any> | null}
 */
export function decodeJwtPayload(jwt) {
  if (typeof jwt !== 'string') return null;
  const parts = jwt.split('.');
  if (parts.length !== 3 || !parts[0] || !parts[1] || !parts[2]) {
    return null;
  }
  try {
    let base64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const padLength = (4 - (base64.length % 4)) % 4;
    base64 += '='.repeat(padLength);
    const binary = atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    const json = new TextDecoder().decode(bytes);
    const parsed = JSON.parse(json);
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

/**
 * 从官方签发的 id_token 提取账号画像信息（对齐 openai/codex token_data.rs）
 * @param {string} idToken
 * @param {string} [accessToken]
 */
export function extractIdTokenProfile(idToken, accessToken) {
  const idClaims = decodeJwtPayload(idToken) || {};
  const authClaims = idClaims['https://api.openai.com/auth'] || {};
  const profileClaims = idClaims['https://api.openai.com/profile'] || {};
  const accessClaims = accessToken ? decodeJwtPayload(accessToken) || {} : {};

  const expSeconds =
    typeof accessClaims.exp === 'number'
      ? accessClaims.exp
      : typeof idClaims.exp === 'number'
        ? idClaims.exp
        : null;

  const rawPlan = authClaims.chatgpt_plan_type;
  const planType =
    typeof rawPlan === 'string' && rawPlan.trim()
      ? rawPlan.trim().toLowerCase()
      : 'free';

  return {
    email: idClaims.email || profileClaims.email || null,
    name: idClaims.name || profileClaims.name || null,
    accountId: authClaims.chatgpt_account_id || null,
    userId: authClaims.chatgpt_user_id || authClaims.user_id || null,
    planType,
    expiresAt: expSeconds ? new Date(expSeconds * 1000).toISOString() : null
  };
}

/**
 * 构造与 openai/codex 完全兼容的官方 OAuth auth.json 对象
 * @param {{ id_token: string, access_token: string, refresh_token: string }} tokens
 * @param {Date} [now]
 */
export function buildOfficialAuthConfig(tokens, now = new Date()) {
  if (!tokens || typeof tokens !== 'object') {
    throw new Error('OAuth 响应为空，无法生成 auth.json');
  }
  const { id_token: idToken, access_token: accessToken, refresh_token: refreshToken } = tokens;
  if (!idToken || !accessToken || !refreshToken) {
    throw new Error('OAuth 响应缺少 id_token、access_token 或 refresh_token');
  }

  const profile = extractIdTokenProfile(idToken, accessToken);

  return {
    auth_mode: 'chatgpt',
    OPENAI_API_KEY: null,
    tokens: {
      id_token: idToken,
      access_token: accessToken,
      refresh_token: refreshToken,
      account_id: profile.accountId || null,
      oauth_provenance: {
        issuer: OPENAI_AUTH_BASE,
        client_id: CODEX_CLIENT_ID
      }
    },
    last_refresh: now.toISOString()
  };
}

function pickNonEmptyString(...candidates) {
  for (const candidate of candidates) {
    if (typeof candidate === 'string' && candidate.trim()) {
      return candidate.trim();
    }
  }
  return null;
}

function toValidIsoString(value) {
  if (typeof value === 'number' && Number.isFinite(value) && value > 0) {
    return new Date(value * 1000).toISOString();
  }
  if (typeof value === 'string' && value.trim()) {
    const parsed = Date.parse(value);
    if (Number.isFinite(parsed)) {
      return new Date(parsed).toISOString();
    }
  }
  return null;
}

/**
 * 从 ChatGPT 网页会话响应与 accessToken JWT 中联合提取账号画像（JWT Claims 自动兜底补全）
 * @param {Record<string, any> | null | undefined} session
 */
export function extractWebSessionProfile(session) {
  if (!session || typeof session !== 'object') {
    return {
      email: null,
      name: null,
      accountId: null,
      userId: null,
      planType: 'free',
      accessTokenExpAt: null,
      sessionExpiresAt: null,
      expiresAt: null,
      hasRefreshToken: false
    };
  }

  const accessClaims = session.accessToken ? decodeJwtPayload(session.accessToken) || {} : {};
  const authClaims = accessClaims['https://api.openai.com/auth'] || {};
  const profileClaims = accessClaims['https://api.openai.com/profile'] || {};

  const accountId = pickNonEmptyString(
    session.account?.id,
    authClaims.chatgpt_account_id
  );
  const rawPlan = pickNonEmptyString(
    session.account?.planType,
    authClaims.chatgpt_plan_type,
    'free'
  );
  const planType = rawPlan ? rawPlan.toLowerCase() : 'free';
  const userId = pickNonEmptyString(
    session.user?.id,
    authClaims.chatgpt_user_id,
    authClaims.user_id
  );
  const email = pickNonEmptyString(
    session.user?.email,
    profileClaims.email,
    accessClaims.email
  );
  const name = pickNonEmptyString(
    session.user?.name,
    profileClaims.name,
    accessClaims.name
  );

  const accessTokenExpAt = toValidIsoString(accessClaims.exp);
  const sessionExpiresAt = toValidIsoString(session.expires);
  let expiresAt = accessTokenExpAt || sessionExpiresAt || null;
  if (accessTokenExpAt && sessionExpiresAt) {
    const accessMs = Date.parse(accessTokenExpAt);
    const sessionMs = Date.parse(sessionExpiresAt);
    expiresAt = new Date(Math.min(accessMs, sessionMs)).toISOString();
  }

  const hasRefreshToken =
    typeof session.refreshToken === 'string' && Boolean(session.refreshToken.trim());

  return {
    email,
    name,
    accountId,
    userId,
    planType,
    accessTokenExpAt,
    sessionExpiresAt,
    expiresAt,
    hasRefreshToken
  };
}

/**
 * 构造供 Codex / Codex++ 使用的网页会话 auth.json（支持免手机号从浏览器登录态直出）
 * 注意：网页端 /api/auth/session 通常不返回 OAuth refresh_token，如未返回则置为 ""。
 * @param {Record<string, any>} session
 * @param {Date} [now]
 */
export function buildLegacySessionSnapshot(session, now = new Date()) {
  if (!session || !session.accessToken) {
    throw new Error('缺少有效的 ChatGPT accessToken');
  }

  const profile = extractWebSessionProfile(session);
  const accountId = profile.accountId || null;
  const email = profile.email || '';
  const planType = profile.planType || 'free';
  const userId = profile.userId || '';
  const iat = Math.floor(now.getTime() / 1000);
  const exp = profile.expiresAt
    ? Math.floor(Date.parse(profile.expiresAt) / 1000)
    : iat + 30 * 24 * 3600;

  const jwtHeader = { alg: 'none', typ: 'JWT', cpa_synthetic: true };
  const jwtPayload = {
    iat,
    exp,
    'https://api.openai.com/auth': {
      chatgpt_account_id: accountId || '',
      chatgpt_plan_type: planType,
      chatgpt_user_id: userId,
      user_id: userId
    },
    email
  };

  const syntheticIdToken = `${base64UrlEncodeJson(jwtHeader)}.${base64UrlEncodeJson(jwtPayload)}.synthetic`;
  const realRefreshToken =
    typeof session.refreshToken === 'string' && session.refreshToken.trim()
      ? session.refreshToken.trim()
      : '';

  return {
    auth_mode: 'chatgpt',
    OPENAI_API_KEY: null,
    tokens: {
      id_token: syntheticIdToken,
      access_token: session.accessToken,
      refresh_token: realRefreshToken,
      account_id: accountId
    },
    last_refresh: now.toISOString()
  };
}

/**
 * 生成免手动搬运文件的一键写入 .codex/auth.json 终端命令（UTF-8 无 BOM）
 * @param {string} jsonContent
 * @param {'windows'|'unix'} [platform]
 * @returns {string}
 */
export function buildAuthInstallCommand(jsonContent, platform = 'windows') {
  if (typeof jsonContent !== 'string' || !jsonContent.trim()) {
    throw new Error('缺少 auth.json 内容，无法生成写入命令');
  }
  const b64 = utf8ToBase64(jsonContent);
  if (platform === 'unix') {
    return `mkdir -p ~/.codex && printf '%s' '${b64}' | (base64 -d 2>/dev/null || base64 -D) > ~/.codex/auth.json`;
  }
  return `$d=Join-Path $env:USERPROFILE '.codex';New-Item -ItemType Directory -Force -Path $d|Out-Null;[IO.File]::WriteAllBytes((Join-Path $d 'auth.json'),[Convert]::FromBase64String('${b64}'))`;
}

/**
 * 解析并钳制设备码轮询间隔（毫秒）
 * @param {unknown} rawInterval
 * @returns {number}
 */
export function sanitizePollIntervalMs(rawInterval) {
  const parsed = Number.parseInt(String(rawInterval ?? ''), 10);
  const seconds = Number.isFinite(parsed) && parsed > 0 ? parsed : 5;
  const clampedSeconds = Math.min(Math.max(seconds, 3), 30);
  return clampedSeconds * 1000;
}

/**
 * 将 ChatGPT Session HTTP 错误状态归类为可读诊断信息
 * @param {number} status
 * @returns {{ errorCode: string, errorMessage: string }}
 */
export function classifySessionHttpFailure(status) {
  if (status === 401) {
    return {
      errorCode: 'UNAUTHORIZED',
      errorMessage: '未检测到 ChatGPT 网页登录，请先前往 chatgpt.com 登录账号。'
    };
  }
  if (status === 403) {
    return {
      errorCode: 'FORBIDDEN',
      errorMessage: '访问 chatgpt.com 被安全策略拦截 (403)，请先打开 chatgpt.com 网页确认可正常对话并刷新重试。'
    };
  }
  if (status === 429) {
    return {
      errorCode: 'RATE_LIMITED',
      errorMessage: '请求 ChatGPT 会话接口过于频繁 (429)，请稍等片刻后重试。'
    };
  }
  return {
    errorCode: 'HTTP_ERROR',
    errorMessage: `获取 ChatGPT 会话失败（HTTP ${status}），请检查网络或代理节点后重试。`
  };
}

/**
 * 分类 Device Auth 接口返回的异常状态
 * @param {number} status
 * @param {'usercode'|'poll'|'token'} stage
 * @returns {{ errorCode: string, errorMessage: string }}
 */
export function classifyDeviceAuthFailure(status, stage) {
  if (stage === 'usercode' && status === 404) {
    return {
      errorCode: 'DEVICE_AUTH_DISABLED',
      errorMessage: 'OpenAI 授权服务当前未开启设备码入口 (404)，请在终端执行 codex login 完成登录。'
    };
  }
  if (stage === 'poll' && (status === 403 || status === 404)) {
    return {
      errorCode: 'PENDING',
      errorMessage: '等待浏览器完成授权确认…'
    };
  }
  if (stage === 'poll' && (status === 400 || status === 410)) {
    return {
      errorCode: 'EXPIRED',
      errorMessage: '本次设备授权码已失效或过期，请重新生成授权码。'
    };
  }
  if (status === 429) {
    return {
      errorCode: 'RATE_LIMITED',
      errorMessage: '授权服务请求过于频繁 (429)，请稍后再试。'
    };
  }
  return {
    errorCode: 'OAUTH_ERROR',
    errorMessage: `OpenAI 授权接口返回异常 (HTTP ${status})，请检查代理连通性或重试。`
  };
}
