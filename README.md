# 说话 · Shuohua

> 极简跨平台中文 AI 语音输入工具（macOS & Windows）——按住快捷键直接说，实时流式识别 + 去口癖润色 + 自动落字到当前光标处。

## 核心特性

- **双引擎直连阿里云生态**
  - **阿里云百炼实时 ASR（推荐）**：原生 WebSocket 流式推送 16kHz PCM，支持 `fun-asr-realtime` / `paraformer-realtime-v2`，只需一把 `DASHSCOPE_API_KEY` 即可同时完成语音识别与千问润色。
  - **通义听悟开放平台官方实时 API**：内置阿里云 ACS3-HMAC-SHA256 签名，自动创建实时转写任务、推流并在松手后自动停止任务防多余计费。
- **KV-Cache 友好的中文极速润色**
  - 内置 4 种风格：**原文直出 / 轻度润色（去口癖、改口修正）/ 清晰 Prompt（长口述自动结构化）/ 正式书面**。
  - 支持个人专有名词词典（排序固化在 System Prompt 中，提升服务端 KV-Cache 命中率）。
- **无打扰跨平台体验（macOS & Windows）**
  - 按住右 `Option`（Mac）/ 右 `Alt`（Windows）说话，松手即上屏；组合键自动防误触。
  - 底部透明悬浮胶囊，不抢当前输入框焦点，实时显示音量波形与转写字幕。
  - 上屏后自动无痕还原你原本的剪贴板内容；密钥经系统 `safeStorage` 加密保存在本地。

## 快速开始

需要 Node.js 20+：

```bash
npm install
npm run dev
```

### 打包安装包

```bash
# macOS (.dmg / .zip)
npm run pack:mac

# Windows (.exe)
npm run pack:win
```

推送 `v*` 标签到 GitHub 时，内置的 `.github/workflows/release.yml` 会自动同时构建 macOS 与 Windows 安装包并上传至 GitHub Releases。

## 开源协议

本项目基于 [MIT License](LICENSE) 开源。
