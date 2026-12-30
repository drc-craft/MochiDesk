# MochiDesk

> **v0.1.0-beta（公开测试版）** · 有生活感、会记事、可 DIY 的 Windows 10/11 透明桌面伙伴。

MochiDesk 使用 **Tauri 2 + Rust + React 19** 构建，用高质量透明 VP9 视频驱动角色在桌面上真实互动：可以 0 API 开箱当纯粹的桌面活物，也可以接入自己的大模型与语音服务，成为拥有连续记忆与独立性格的桌面伴侣。

<p align="center">
  <img src="docs/demo.webp" width="340" alt="MochiDesk 真机演示" />
</p>

## 核心特性

- **像素级透明与物理互动**：Win32 256×256 1-bit 掩码逐像素鼠标穿透、自由拖拽停靠、窗口顶沿物理栖息、任务栏底边自主散步与闲置探头偷看；日常播放零逐帧像素采样，多宠常驻轻开销。
- **开箱活物（0 API 可玩）**：内置快脑 `LifeDirector`（摸头开心、连戳警告/炸毛/记仇、轻揉安抚、35～90 秒自然呼吸小动作、听歌 BPM 律动、突发巨响轻弹惊吓与离线本地兜底对话）。
- **接 API 质变（连续记忆与酒馆角色卡）**：支持任意 OpenAI 兼容接口（含本机 Ollama）SSE 真流式对话；四层连续记忆引擎（跨重启情景线、第一人称心智白板与「她的小本本」、关键词情景回忆、离线小日子）；支持拖入/导出 **SillyTavern V2/V3 角色卡（PNG/JSON）** 与关键词设定集。
- **语音闭环**：内置 Windows 系统离线语音保底 + 云端 OpenAI 兼容 / 硅基流动 / 本机开源兼容 TTS，支持按住快捷键语音输入（PTT）。
- **多宠同台与小剧场**：支持 **1 主宠 + 最多 3 只伴宠**同台，每只伴宠可独立换肤与切性格，近身自动防重叠与性格问候、伴宠纯本地吃瓜联动、以及单次 API 驱动的多宠小剧场。
- **`.mochipack` 一键换装 & 开放插件桥**：直接把 `.mochipack` 角色包拖进桌宠即可安全校验并原地换装；可选开启本机 `127.0.0.1` 鉴权事件桥 **MochiBridge**（附 Python / Node 零依赖 SDK，见 [SDK 文档](scripts/sdk/README.md)）。
- **本机隐私与克制设计**：无遥测、无自建后端；API 密钥使用 Windows DPAPI 按当前用户加密存储；划词/截屏/屏幕陪看/闹钟等扩展全部默认关闭（按需开启）。

## 快速试玩（Windows 10/11）

1. 前往本仓库 **Releases** 页面下载 `v0.1.0-beta` 安装包（`.exe` 或 `.msi`）并安装。
   - 开源测试版未购买商业代码签名证书，首次运行若 Windows SmartScreen 弹出蓝色提示，点击「**更多信息 → 仍要运行**」即可（或自行源码构建）。
   - 若系统缺少 WebView2 运行时，首次安装时请保持联网。
2. 启动后桌宠会出现在桌面：
   - **左键**摸头/轻戳互动，**拖拽**放到任意应用窗口顶沿可自动坐下，**右键**打开快捷菜单（换动作、召唤伴宠、切始终置顶、打开控制台）。
3. **可选接入 AI 与语音**：右键进入控制台，在「AI 与小本本」选择模板或填写兼容接口（本机 Ollama 如 `http://localhost:11434/v1` 可留空密钥）；在「语音」开启朗读（未配置云端时默认使用 Windows 本机离线语音）。

## 制作自己的桌宠角色

配套开源工作台 **FlowHarvester** 支持从任意纯色幕布视频（Google Flow / 即梦 / 可灵 / 海螺 / Wan / ComfyUI 或本地视频）一键完成数学抠像、热区标注、灵魂台词配置、导出 `.mochipack`（直接拖进 MochiDesk 换装），并支持同步导出微信 GIF / Telegram 贴纸 / 透明 WebP 动态表情包。

- 配套工作台仓库：**`FlowHarvester`**（https://github.com/drc-craft/FlowHarvester）

## 源码开发与构建

前置环境：Node.js 22+（推荐 24+）、Rust MSVC 工具链、Visual Studio C++ 构建工具、Windows SDK 与 WebView2。

```powershell
npm ci
npm run tauri dev      # 启动开发调试
npm run tauri build    # 构建安装包（产物在 src-tauri/target/release/bundle/）
```

自动化验证：

```powershell
cargo test --manifest-path src-tauri/Cargo.toml --lib
node --test tools/test_*.mjs
npm run build
```

更多目录结构与皮肤包契约见 [ARCHITECTURE.md](ARCHITECTURE.md) 与 [AGENTS.md](AGENTS.md)。

## 隐私与安全提醒

- 所有配置、记忆与密钥仅保存在本机 `%USERPROFILE%\.mochidesk\`，**请勿将整个目录、日志或 `bridge.json` 分享给他人**。
- 仅向你信任的模型或语音服务商填入 API Key；开启「屏幕陪看」或云端语音时，对应截图/朗读文本会发送至你自行配置的服务商。

## 开源协议与致谢

- **源代码**：采用 [MIT License](LICENSE)。
- **内置角色皮肤（`skins/`）**：不适用 MIT 协议，仅限个人非商用学习与试玩，社区同人致谢与非官方免责声明详见 [ASSETS_LICENSE.md](ASSETS_LICENSE.md)。
