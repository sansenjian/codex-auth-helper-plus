[简体中文](README.md) | **English**

# 🔐 Codex Auth Helper Plus

[![Version](https://img.shields.io/badge/version-1.3.0-blue.svg)](./extension/manifest.json)
[![Manifest V3](https://img.shields.io/badge/Chrome_Extension-Manifest_V3-orange.svg)](https://developer.chrome.com/docs/extensions/mv3/intro/)
[![Local Only](https://img.shields.io/badge/Security-100%25_Local-green.svg)](#-security-and-privacy-commitment)
[![License](https://img.shields.io/badge/License-MIT-purple.svg)](LICENSE)

> Customized and enhanced from [`zhishile/codex-auth-helper`](https://github.com/zhishile/codex-auth-helper) under the MIT License. Focused on **phone-free web-session export** and seamless integration with **Codex++** and Codex clients.

**Codex Auth Helper Plus** is a local-first Chrome extension for **Codex++**, Codex CLI, and desktop developers. Designed for users who **already have a signed-in ChatGPT web session in Chrome but cannot pass SMS/phone verification on Codex OAuth**, it prioritizes generating a compatible `auth.json` directly from your browser session (decoding `accessToken` JWT claims to fill `account_id`, plan tier, and true expiration), while keeping the official Device Code OAuth flow available inside a collapsible panel.

---

## 🌟 Core Features (v1.3.0)

- 🚀 **Phone-Free Web Session Export (Primary Channel)**:
  - Reuses your existing `https://chatgpt.com` login session (email, Google, or Apple login) to generate a Codex / Codex++-compatible `auth.json` locally—no extra OAuth phone check required.
  - Combines `/api/auth/session` with decoded `accessToken` JWT claims to automatically populate `account_id`, `plan_type`, `user_id`, `email`, and accurate expiration countdowns.
- ⚡ **Built for Codex++ & Fast Local Writing**:
  - One-click **Download `auth.json`** (Blob-backed overwrite) and **Copy JSON** (ready to import into Codex++).
  - Built-in **One-Click Terminal Write Commands** (UTF-8 without BOM via PowerShell for `%USERPROFILE%\.codex\auth.json`, plus macOS/Linux command for `~/.codex/auth.json`).
- 🔑 **Optional Official OAuth Device Code Flow**:
  - Still available in a collapsible accordion (`codex login --device-auth` equivalent) for accounts with phone verification that want a rotatable `refresh_token`.
- 🔒 **100% Local & Official Endpoints Only**:
  - Communicates strictly with `chatgpt.com` and `auth.openai.com`—zero third-party servers.

---

## 📖 Complete Usage Guide

### Step 1: Load the Extension (Developer Mode)

> [!IMPORTANT]
> Select the **`extension`** subfolder (containing `manifest.json`), **not** the repository root; otherwise Chromium will fail with "Manifest file is missing or unreadable".

1. Clone or download this repository:
   ```bash
   git clone https://github.com/sansenjian/codex-auth-helper-plus.git
   ```
2. Open `chrome://extensions/` (or `edge://extensions/`).
3. Enable **Developer mode**.
4. Click **Load unpacked** and choose the **`extension`** directory.
5. Pin **Codex Auth Helper** to your browser toolbar.

---

### Step 2: Export `auth.json` Without Phone Verification

1. Sign in to [ChatGPT](https://chatgpt.com/) in your browser (Google, Apple, or email web login; even a Free tier web account works for client identity checks).
2. Click the **Codex Auth Helper** icon.
3. Verify the popup shows:
   - **Channel Mode**: Web session ready
   - **Account ID**: A valid non-empty ID (if missing, refresh `chatgpt.com`, select a workspace, and click **Refresh Session**).
   - **Expiration Countdown**: Accurate remaining lifetime of the `access_token` (typically ~10 days).
4. Export using any of the options:
   - **For Codex++**: Click **Copy JSON** to paste/import into Codex++, or click **Download auth.json**.
   - **Direct CLI / File Write**:
     - **Windows**: Click **Copy Windows Write Command (PowerShell)** and run it in PowerShell to write `%USERPROFILE%\.codex\auth.json` (UTF-8 without BOM).
     - **macOS / Linux**: Expand the guide accordion in the popup and click **Copy macOS / Linux Write Command** to write `~/.codex/auth.json`.

---

### Step 3: Working with Codex++ / Codex

#### Mode A: Hybrid Mode with Codex++ (Recommended: Web Session Identity + Custom API Gateway)

When using Codex++ with custom API relays, pure API mode (`requires_openai_auth = false` without `tokens`) can block features that expect an authenticated ChatGPT account. Combining this extension with Codex++ resolves that cleanly:

1. Import the `auth.json` exported by this extension into Codex++ (or select your account under native auth selection alongside the Codex++ gateway).
2. Verify `~/.codex/config.toml` routes the `openai` provider to Codex++'s local gateway:
   ```toml
   model_provider = "openai"
   openai_base_url = "http://127.0.0.1:57321/v1"
   ```
   And `~/.codex/auth.json` will hold both Codex++'s local gateway `OPENAI_API_KEY` (`cpx-gw-codex-...`) and the extension's `auth_mode: "chatgpt"` + `tokens`.
3. Result:
   - Codex recognizes a valid signed-in ChatGPT account via `tokens` and `account_id`;
   - Inference requests continue routing through your Codex++ custom API relay without consuming your ChatGPT web account quota.
4. **Renewal**: When the web `access_token` expires (~10 days), reopen the extension, click **Refresh Session**, and re-import into Codex++ (if overwriting `.codex/auth.json` manually, preserve the existing `"OPENAI_API_KEY"` field or trigger a Codex++ sync).

#### Mode B: Direct Official Connection (Without Custom Relays)

1. Clear/disable custom API relay mode in Codex++ Manager.
2. Remove leftover `model_provider = "custom"`, `openai_base_url`, `model_catalog_json`, and `[model_providers.custom]` blocks from `~/.codex/config.toml` (keep your `[mcp_servers.*]`, `[plugins.*]`, and `[projects.*]` sections).
3. Write the exported `auth.json` to `~/.codex/auth.json` and restart Codex.

---

## ⚠️ Notes & Technical Boundaries

1. **Why `refresh_token` is `""` in web-session exports**:
   ChatGPT's web `/api/auth/session` endpoint does not issue an OAuth `refresh_token`. The extension leaves `refresh_token` as `""` instead of writing a fake `"placeholder"` string. When your `access_token` expires or a direct client attempts a background refresh, simply reopen the extension, click **Refresh Session**, and overwrite `auth.json`.
2. **Official Device Code flow (Optional)**:
   If you have a phone-verified account and want a rotatable `refresh_token`, expand the **Optional: Official OAuth Device Code** accordion in the popup.
3. **No security bypass claims**:
   This tool only converts your already authenticated browser session locally and does **not** bypass OpenAI risk checks, CAPTCHAs, or SMS verification.

---

## 🔒 Security and Privacy Commitment

- **Zero Third-Party Transmission**: Network calls are strictly limited to `https://chatgpt.com/*` and `https://auth.openai.com/*`.
- **In-Memory Processing**: Web session conversion runs locally in memory; optional Device Code state is stored solely in `chrome.storage.session`.
- **Minimal Permissions**:
  - `downloads`: Triggered only when clicking Download.
  - `storage` & `alarms`: Used only for optional Device Code polling in `chrome.storage.session`.
  - `https://chatgpt.com/*` & `https://auth.openai.com/*`: Used solely for web session inspection and optional official Device Code auth.

---

## 🧪 Running Unit Tests

```bash
node --check extension/lib/auth-core.js
node --check extension/background.js
node --check extension/popup/popup.js
node --test tests/auth-core.test.mjs tests/background.test.mjs
```

---

## 📜 License & Attribution

Licensed under the [MIT License](LICENSE). Based on [`zhishile/codex-auth-helper`](https://github.com/zhishile/codex-auth-helper); please retain original author attribution and license notices when modifying or redistributing.
