# MochiDesk 架构地图（AGENTS.md）

> 面向 AI Coding Agent 的零盲搜定位手册。修改前先查此表，直达目标文件与工程契约。

## 1. 构建、检查与验证命令速查

| 用途 | 命令 |
| --- | --- |
| 前端类型检查与打包 | `npm run build`（`tsc && vite build`） |
| 前端开发服 / Tauri 调试 | `npm run dev` / `npm run tauri dev` |
| Rust 后端单测 / 快速检查 | `cargo test --manifest-path src-tauri/Cargo.toml --lib` / `cargo check --manifest-path src-tauri/Cargo.toml` |
| 前端全量回归测试 | `node --test tools/test_*.mjs` |

## 2. Rust 后端模块职责映射（`src-tauri/src/`）

| 文件 | 核心职责 |
| --- | --- |
| `lib.rs` | 主入口：插件装配、`generate_handler![]` 命令注册、后台监控与 MochiBridge 启动 |
| `core/state.rs` | `ActorState` + `SharedState`（`PetState` 兼容别名）、布局常量、`HitMaskData` 1-bit 掩码与配置持久化 |
| `core/actors.rs` | 多宠 Actor 注册表（1 主宠 `main` + 最多 3 只伴宠 `pet-2/3/4`）、`Actor`/`MainOnly` 编译级隔离与召唤/换肤/遣返 |
| `core/config.rs` + `secret_store.rs` | `~/.mochidesk/` 配置/AI/记忆/提醒/暂存架原子读写与 Windows DPAPI 密钥加密存储 |
| `core/skin_manifest.rs` + `skin_loader.rs` | 皮肤、动作（`video`/`static`）、热区与主题契约、双目录扫描与 2 秒热重载 |
| `core/life_manifest.rs` + `life_runtime.rs` | `life.json v1` 灵魂契约校验、用户覆写隔离存储与跨重启陪伴时长心跳 |
| `core/mochipack.rs` | `.mochipack` 内存先验安全解压（防路径穿越/符号链接/压缩炸弹）与同卷原子换装 |
| `bridge/`（`mod.rs` / `http.rs`） | 默认关闭的本机 `127.0.0.1` Bearer Token HTTP+SSE 开放插件桥（`~/.mochidesk/bridge.json`） |
| `desktop/window_ops.rs` + `chat_layout.rs` + `menu_layout.rs` | 物理像素坐标/DPI、停靠吸附、重力掉落、缩放锚点、聊天条避让与截屏/控制台子窗 |
| `desktop/perch.rs` + `roam.rs` + `peek.rs` | 窗口顶沿物理栖息、任务栏底边自主漫游与偷看贴边动画 |
| `desktop/encounter.rs` | 多宠近身防重叠间距、性格化碰面问候与纯本地伴宠吃瓜联动 |
| `desktop/hit_test.rs` | Win32 单线程单次采样多 Actor 逐像素 1-bit 穿透与免穿透矩形热区轮询 |
| `desktop/tray.rs` + `hub_window.rs` | 托盘菜单、原生兜底菜单、控制台独立窗体与全局快捷键注册 |
| `desktop/window_monitor.rs` + `behavior.rs` | Win32 `GetLastInputInfo` 闲置分层、前台 6 类窗口分类、隐私检测与全屏独占隐身 |
| `desktop/reminders.rs` | 自然语言闹钟解析、AI 提醒标签提取与后台到期调度器 |
| `commands/window.rs` + `settings.rs` + `skin.rs` + `life.rs` | 窗口/拖拽/缩放/掩码、设置热更新、皮肤与灵魂覆写 Tauri 命令 |
| `commands/ai_media.rs` + `notebook.rs` + `voice.rs` + `export.rs` | AI 对话、四层记忆本、PTT 语音输入、TTS 合成/克隆、图像工具、剪贴板、SMTC 与安全 JSON 导出 |
| `perception/rhythm_dsp.rs` + `processing.rs` | **纯算法音乐律动 DSP**（零 Win32/WASAPI/Tauri 依赖）：多频段滤波、防倍频 BPM 与 `chill`/`rock` 双档切换 |
| `perception/media.rs` + `startle.rs` | Windows WASAPI Loopback 低功耗采集、突发响度惊吓与按需 SMTC 媒体控制 |
| `perception/sensors.rs` | `sysinfo` CPU/RAM 滞回告警、番茄钟倒计时与时间工具 |
| `perception/screen_watch.rs` + `watch_capture.rs` + `watch_frames.rs` | 屏幕陪看窗口锁定/白名单、Win32 客户区捕获、dHash 双帧拼接与内存 JPEG 离线 OCR 隐私拦截 |
| `perception/ocr.rs` + `clipboard.rs` + `img_tools.rs` + `mic_capture.rs` | 框选截屏与原生 OCR、剪贴板双连复制、图片压缩/抠底、WASAPI 16kHz 内存麦克风采集 |
| `ai_voice/ai.rs` + `prompt_builder.rs` + `providers.rs` + `net.rs` | OpenAI 兼容 SSE 流式对话、去客服味分轨提示词、多服务商模板与频控 HTTP 客户端 |
| `ai_voice/memory.rs` + `reflection.rs` | L0 跨重启情景线、L1 第一人称心智白板后台反思、L2 鲜活情景回忆与 L3 离线小日子 |
| `ai_voice/theatre.rs` | 单次 LLM 请求多宠 3～5 句小剧场剧本生成、离线兜底与单飞顺序朗读 |
| `ai_voice/tts.rs` + `tts_voice_clone.rs` + `stt.rs` + `screen_commentary.rs` | 云端/本地兼容 TTS 与音色克隆、PTT 语音转写与屏幕陪看视觉解说 |

## 3. React 前端模块职责映射（`src/`）

| 文件 | 核心职责 |
| --- | --- |
| `main.tsx` + `windows/PetStageWindow.tsx` + `MenuWindow.tsx` | 主/伴宠舞台窗口与独立透明右键菜单窗口，按 label 懒加载 `main`/`pet-2..4`/`hub`/`snipper`/`menu*` |
| `features/stage/usePetRuntime.ts` + `useMochiBridge.ts` | 后端事件订阅中枢、设置热同步、音频高频 `audioBeatRef`、传感器与插件桥演出承接 |
| `features/stage/UnifiedStagePlayer.tsx` + `useStageFrames.ts` | 统一单引擎舞台播放器（VP9 透明 `<video>` + 瞬时静态 `<img>` + SVG 回退）与交叉溶解 |
| `features/stage/useHitMaskSync.ts` + `hitMask.ts` | 资产切换时同步静态 256×256 1-bit 掩码 + 悬浮 DOM 免穿透物理矩形（日常播放零 `getImageData`） |
| `features/interaction/usePetStateMachine.ts` + `stagePlan.ts` + `useStageAsset.ts` | 统一优先级仲裁状态机、动作意图与 `facing` 朝向镜像解析 |
| `features/interaction/lifeDirector.ts` + `useLifeDirector.ts` + `lifeRhythm.ts` | 快脑 System 1 本地状态机、35~90s 自然呼吸小动作、自主漫游与慢脑 `lifePrompt.ts` |
| `features/interaction/usePetInteractions.ts` + `useDragAndDock.ts` + `useEnsemble.ts` | AI 流式对话/离线回复、拖拽/停靠/身体热区触摸、文件投喂与多宠群演/吃瓜 |
| `features/interaction/usePetFeedback.ts` + `useBubbleController.ts` + `useScreenWatch.ts` | 摸头呼噜微动效、气泡生命周期与打字机循环、屏幕陪看交互 |
| `features/interaction/*.tsx` + `features/audio/MusicOverlay.tsx` + `ttsPlayer.ts` | 悬浮气泡、底栏胶囊聊天条、音乐浮标、快捷圆钮、小挎包、自定义菜单与语音队列 |
| `windows/HubWindow.tsx` + `features/hub/*` | MochiDesk 控制台独立窗口（角色与外观 / 灵魂与角色卡 / 扩展中心 / AI 与小本本 / 语音 / 常规与 MochiBridge） |
| `windows/SnipperWindow.tsx` | 全屏透明框选截屏遮罩层 |
| `features/skin/` + `services/` + `types/pet.ts` | 皮肤加载、酒馆角色卡解析、热区/台词/动作解析与集中式前后端类型契约 |

## 4. 皮肤与本地数据

- `skins/gemini_classic/` 与 `skins/deepseek_whale/` 为内置官方皮肤；用户扩展目录为 `%APPDATA%\com.mochidesk.app\skins`；角色资产制作与 `.mochipack` 打包由独立配套工作台 **FlowHarvester** 负责。
- 配置、AI、记忆本、提醒、小挎包与 `bridge.json` 存放在 `~/.mochidesk/`（兼容读取旧 `~/.star-cat-pet/`）；TTS 缓存优先使用应用数据目录。

## 5. 核心工程约束（修改必读）

1. **物理像素 vs CSS 逻辑像素**：Tauri `outer_position()` / `inner_size()` / Win32 `GetWindowRect` / `overlay_phys_rects` 全部使用**物理像素**；`logical_size`、`top_safe_area_for`、`chat_bar_height_for`、`set_size(LogicalSize)` 与前端 DOM 矩形使用**CSS 逻辑像素**，换算必须乘除 `scale_factor()` / `devicePixelRatio`。
2. **免穿透热区同步链路**：后端 `hit_test.rs` 单线程单次采样遍历在线 Actor，优先命中 `overlay_phys_rects`，再查各自 1-bit `HitMask`，最后按需调用 `set_ignore_cursor_events`。
3. **`rhythm_dsp.rs` 纯算法隔离**：严禁引入任何 `windows`、`windows_sys` 或 `tauri` 依赖，保持纯 Rust 离线可测。
4. **多宠与插件桥边界**：核心保持 1× 共享感知、1× 单线程穿透轮询、伴宠零并发 AI/TTS；外部玩法插件走 `MochiBridge` 本地事件桥，不侵入主内核。
5. **模块体积上限**：业务源码单文件严格控制在 **650 行以内**，严禁把多套子系统重新堆回 `lib.rs` 或单一大 Hook。
