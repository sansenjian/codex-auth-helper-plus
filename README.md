**简体中文** | [English](README.en.md)

# 🔐 Codex 认证助手 (Codex Auth Helper Plus)

[![Version](https://img.shields.io/badge/version-1.3.0-blue.svg)](./extension/manifest.json)
[![Manifest V3](https://img.shields.io/badge/Chrome_Extension-Manifest_V3-orange.svg)](https://developer.chrome.com/docs/extensions/mv3/intro/)
[![Local Only](https://img.shields.io/badge/Security-100%25_Local-green.svg)](#-安全与隐私承诺)
[![License](https://img.shields.io/badge/License-MIT-purple.svg)](LICENSE)

> 本项目基于开源仓库 [`zhishile/codex-auth-helper`](https://github.com/zhishile/codex-auth-helper) 进行定制改造（保留 MIT 协议与原作者署名），重点解决**无手机号验证时无法通过官方 OAuth 登录 Codex / Codex++** 的问题。

**Codex 认证助手** 是一款面向 **Codex++**、Codex CLI 与桌面端开发者的本地辅助 Chrome 扩展程序。它**优先复用您当前浏览器已登录的 ChatGPT 网页会话**，纯本地提取并生成标准 `auth.json`（自动从 `accessToken` JWT Claims 兜底补全 `account_id`、套餐等级与真实过期时间），同时在折叠面板中保留官方 OAuth 设备码作为可选通道。

---

## 🌟 核心特性 (v1.3.0)

- 🚀 **免手机验证 · ChatGPT 网页会话直出 `auth.json`（主通道）**：
  - 只要您已在 Chrome 中登录 `chatgpt.com`（邮箱、Google、Apple 等常规网页登录态），无需经过 `auth.openai.com` 的手机验证，打开插件即可直接导出兼容 `auth.json`。
  - 联合解析 `/api/auth/session` 与 `accessToken` JWT Claims，自动兜底提取 `account_id`、`plan_type`、`user_id`、`email` 与真实 Token 到期倒计时，避免字段缺失导致 Codex++ 卡在加载页。
- ⚡ **专为 Codex++ / Windows & macOS 打造的一键写入**：
  - 支持 **下载 `auth.json`**（Blob 同名覆盖）、**一键复制 JSON 内容**（可直接导入 Codex++）。
  - 内置 **一键复制 PowerShell / Shell 写入命令**（UTF-8 无 BOM 直写 `%USERPROFILE%\.codex\auth.json` 或 `~/.codex/auth.json`），避开浏览器下载器自动改名的问题。
- 🔑 **保留官方 OAuth 设备码可选通道**：
  - 在下方折叠卡片中保留等价 `codex login --device-auth` 的官方 Device Code 流程，适合有可用手机号且希望获取长期可轮换 `refresh_token` 的账号。
- 🔒 **纯本地闭环处理**：
  - 仅在浏览器本地与官方域名 `chatgpt.com` / `auth.openai.com` 通信，**绝无任何第三方上报服务器**。

---

## 📖 完整使用说明

### 第一步：安装扩展（Chrome / Edge 开发者模式）

> [!IMPORTANT]
> 加载时请务必选择仓库内的 **`extension`** 子目录（包含 `manifest.json`），不要选择仓库根目录，否则浏览器会提示“清单文件缺失或不可读取”。

1. 克隆或下载解压本仓库到本地：
   ```bash
   git clone https://github.com/sansenjian/codex-auth-helper-plus.git
   ```
2. 打开 Chrome 或 Edge 扩展管理页：`chrome://extensions/`（Edge 为 `edge://extensions/`）。
3. 开启右上角 **“开发者模式” (Developer mode)**。
4. 点击 **“加载已解压的扩展程序” (Load unpacked)**，选择仓库中的 **`extension`** 文件夹。
5. 建议将 **Codex 认证助手** 固定到浏览器工具栏，方便随时刷新导出。

---

### 第二步：免手机号提取并导出 `auth.json`

1. 在当前浏览器中正常登录 [ChatGPT 官网](https://chatgpt.com/)（支持 Google / Apple / 邮箱登录；免费账号也可用于认证身份）。
2. 点击浏览器工具栏的 **Codex 认证助手** 图标。
3. 确认面板已正常识别：
   - **通道模式**：`网页会话就绪（免手机验证 · Codex++）`
   - **Account ID**：显示非空的账户 ID（若提示“未解析到”，请打开 `chatgpt.com` 刷新页面并确认已选中工作区，再点插件中的 **“刷新网页会话”**）。
   - **Token 有效至 / 剩余可用**：展示真实 `access_token` 有效期倒计时（网页令牌通常约 10 天）。
4. 根据使用习惯任选一种导出方式：
   - **导入 Codex++（推荐）**：点击 **“复制 JSON 内容”**，前往 Codex++ 中导入账号，或点击 **“下载 auth.json”** 供手动导入。
   - **直接写入 `.codex` 目录**：
     - **Windows**：点击 **“复制 Windows 一键写入命令（PowerShell）”**，打开 PowerShell 粘贴回车即可写入 `%USERPROFILE%\.codex\auth.json`（UTF-8 无 BOM）。
     - **macOS / Linux**：展开插件内的 **“Codex++ / Codex 导入与排查指引”**，点击 **“复制 macOS / Linux 一键写入命令”** 并在终端执行，将写入 `~/.codex/auth.json`。

---

### 第三步：搭配 Codex++ / Codex 使用指南

#### 场景 A：配合 Codex++ 使用（推荐：官方账号态 + 本地网关/自定义 API 混合模式）

很多用户在使用 Codex++ 的“纯 API 模式”时，可能会因为缺少登录态而无法进入部分客户端界面或受限插件。配合本插件导出的 `auth.json` 可以实现**“账号态走网页会话免手机验证 + 模型请求走自定义中转 API”**：

1. 在 Codex++ 中导入或绑定本插件生成的 `auth.json` 账号（不要停留在仅 `OPENAI_API_KEY` 的无账号纯 API 状态）。
2. 确认 `~/.codex/config.toml` 由 Codex++ 同步为类似以下混合结构（官方 `openai` 通道重定向至 Codex++ 本地网关，而非纯 `custom` 免认证模式）：
   ```toml
   model_provider = "openai"
   openai_base_url = "http://127.0.0.1:57321/v1"
   ```
   同时确认 `C:\Users\<用户名>\.codex\auth.json` 中同时保留了 Codex++ 本地网关密钥 `"OPENAI_API_KEY": "cpx-gw-codex-..."` 与插件生成的 `"auth_mode": "chatgpt"`、`"tokens"`。
3. 生效后：
   - Codex 客户端会通过 `tokens` 和 `account_id` 识别为已登录的 ChatGPT 账号；
   - 实际对话与推理请求仍走 Codex++ 本地网关转发给你配置的中转 API，**不会消耗 ChatGPT 账号自身的额度**。
4. **到期续期提示**：网页 `access_token` 到期后（通常 10 天），重开插件点 **“刷新网页会话”** 获取新 JSON，在 Codex++ 中重新导入/同步即可；如选择手动覆盖 `.codex/auth.json`，请注意保留原有的 `"OPENAI_API_KEY"` 字段（或之后再打开 Codex++ 让其重新同步）。

#### 场景 B：直连官方 ChatGPT 账号（不使用自定义中转）

1. 在 Codex++ 中选择 **清除 API 模式 / 切回官方登录**（或退出 Codex++）。
2. 检查 `~/.codex/config.toml`，确保已移除自定义的 `model_provider = "custom"`、`openai_base_url`、`model_catalog_json` 及 `[model_providers.custom]` 段（注意保留自己的 `[mcp_servers.*]`、`[plugins.*]`、`[projects.*]` 等个人配置）。
3. 使用插件生成的写入命令或手动覆盖 `~/.codex/auth.json`，再启动 Codex 即可。

---

## ⚠️ 常见问题与技术边界

1. **为什么导出的 `auth.json` 里 `refresh_token` 是空字符串 `""`？**
   ChatGPT 网页端 `/api/auth/session` 接口不签发 OAuth `refresh_token`（只有经过 `auth.openai.com` 官方 OAuth 授权流才会签发）。本插件不再写入旧版的无效 `"placeholder"` 假字符串，而是如实保留 `""`。在 `access_token` 有效期内可正常鉴权使用；若后续直连官方客户端提示刷新失败或 Token 过期，打开本插件点击 **“刷新网页会话”** 再导出覆盖即可。
2. **如果我有可用手机号、想要能自动续期的官方 `refresh_token` 怎么办？**
   展开插件弹窗中的 **“可选：官方 OAuth 设备码授权”** 卡片，按引导打开 `https://auth.openai.com/codex/device` 完成官网授权即可（等价于 `codex login --device-auth`）。
3. **启动 Codex++ 时卡在 Logo 或提示登录失败怎么排查？**
   - 确认插件主界面显示了有效的 `Account ID`（非“未解析到”）。
   - 检查 `~/.codex/config.toml` 是否残留了冲突的 `model_provider = "custom"`（搭配 `requires_openai_auth = false`）或 `forced_login_method` 字段。
   - 若此前用纯 API 模式覆盖过 `~/.codex/auth.json`，请重新从 Codex++ 导入并同步，确认 `auth.json` 中已包含完整的 `tokens` 对象。
4. **关于安全验证的合规声明**：
   本扩展仅在浏览器本地对您已正常登录的合法会话做格式解析与导出，**不会也无法绕过** OpenAI 服务端的风控策略、人机验证或强制手机验证。

---

## 🔒 安全与隐私承诺

- **零第三方数据上传**：扩展仅与官方域名 `https://chatgpt.com/*` 与 `https://auth.openai.com/*` 通信，绝不向任何第三方服务器上传用户信息或令牌。
- **纯本地内存态处理**：网页会话提取和 `auth.json` 构造完全在浏览器本地完成；可选设备码流程状态亦仅保存在 `chrome.storage.session` 内存态，浏览器关闭即自动释放。
- **权限最小化**：
  - `downloads`：仅在您点击下载按钮时保存本地 `auth.json`。
  - `storage` & `alarms`：仅用于可选设备码授权期间维持内存轮询状态，不会将敏感凭据写入磁盘或云同步存储。
  - `https://chatgpt.com/*` & `https://auth.openai.com/*`：分别用于读取当前已登录网页会话及可选官方设备码流程。

---

## 🧪 本地校验与测试

本仓库提供了纯 Node.js（Node 22+ / 26）零依赖单元测试，可直接校验核心授权构造、JWT 兜底解析、终端写入命令生成与 Service Worker 逻辑：

```bash
node --check extension/lib/auth-core.js
node --check extension/background.js
node --check extension/popup/popup.js
node --test tests/auth-core.test.mjs tests/background.test.mjs
```

---

## 📜 许可证与致谢

- 本项目基于 [MIT License](LICENSE) 开源，原始项目来自 [`zhishile/codex-auth-helper`](https://github.com/zhishile/codex-auth-helper)，请继续保留原作者署名与开源协议声明。
