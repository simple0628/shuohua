# 说话 · Shuohua

> 极简跨平台中文 AI 语音输入工具（macOS & Windows）——按住快捷键直接说，实时流式识别 + 去口癖润色 + 自动落字到当前光标处。

## 核心特性

- **双引擎直连阿里云生态**
  - **阿里云百炼实时 ASR（推荐）**：原生 WebSocket 流式推送 16kHz PCM，支持 `fun-asr-realtime` / `paraformer-realtime-v2`，只需一把 `DASHSCOPE_API_KEY` 即可同时完成语音识别与千问润色。
  - **通义听悟开放平台官方实时 API**：内置阿里云 ACS3-HMAC-SHA256 签名，自动创建实时转写任务、推流并在松手后自动停止任务防多余计费。
- **双输出模式，默认忠实原话不总结**
  - **原文直出（默认）**：不做大模型总结或改写，直接把语音识别原文写入输入框，最快、不曲解原意、不丢内容。
  - **AI 轻度整理（可选）**：仅去除「嗯/呃/那个」等口癖、补全标点与专有名词纠错，严禁总结删减原意。
- **无打扰跨平台体验（macOS & Windows）**
  - 默认按一下左 `Control`（Mac）/ 左 `Ctrl`（Windows）开始说话，再按一下停止并自动落字到光标处（也支持按住说话模式）；组合键自动防误触。
  - **三种悬浮窗形式可选**：极简胶囊（无文字 · Typeless 风格）/ 紧凑两行字幕 / 全文滚动面板，不抢当前输入框焦点，支持一键预览与托盘切换。
  - **实时用量与费用估算**：自动记录百炼官方计费秒数与润色 Token，按今日 / 本月 / 累计汇总估算花费，支持自定义单价。
  - 内置全链路运行日志与快捷键诊断面板；上屏后自动无痕还原剪贴板；配置以用户专属权限（`0600`）保存在本地。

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
