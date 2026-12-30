# MochiDesk 架构与皮肤包契约

MochiDesk 是 Windows 10/11 透明桌面伴侣（Tauri 2 + Rust + React 19 + TypeScript + Tailwind CSS 4）。模块级文件索引见 [AGENTS.md](AGENTS.md)。

## 1. 多窗体与多宠架构

`src/main.tsx` 根据窗口 label 懒加载视图，核心坚持 **1× 共享感知、1× 单线程多 Actor 穿透轮询、伴宠零并发 AI/TTS**：

| 窗口 label | 入口 | 职责 |
| --- | --- | --- |
| `main` | `src/windows/PetStageWindow.tsx` | 主宠透明舞台（支持聊天条、TTS、记忆与全部感知） |
| `pet-2` ~ `pet-4` | `src/windows/PetStageWindow.tsx` | 最多 3 只伴宠透明舞台（独立皮肤、独立性格预设与本地触摸/吃瓜） |
| `menu` / `menu-pet-*` | `src/windows/MenuWindow.tsx` | 独立透明右键菜单窗，通过同源 `BroadcastChannel` 与对应舞台通信 |
| `hub` | `src/windows/HubWindow.tsx` | 控制台窗口（外观、灵魂/角色卡、扩展、AI 与小本本、语音、常规与 MochiBridge） |
| `snipper` | `src/windows/SnipperWindow.tsx` | 全屏透明框选截屏与原生 OCR 遮罩层 |

## 2. 皮肤目录与 `.mochipack` 打包规范

- 内置皮肤位于 `skins/`，用户扩展与拖入安装的皮肤位于 `%APPDATA%\com.mochidesk.app\skins\`（同 ID 用户包整体覆盖内置包）。
- 直接将 `.mochipack` 拖入桌宠或在控制台导入，后端 `core/mochipack.rs` 会做内存先验校验（防路径穿越、符号链接、Windows 保留名、2048 文件与 256 MiB 防炸弹限制）后同卷原子安装并原地热换装。

皮肤包目录结构：

```text
<skin_id>/
  skin.json          # 必填：角色信息、动作清单、热区 interaction.zones 与主题
  life.json          # 可选：灵魂契约 v1（性格预设、意图、微剧本、情境演出、关键词设定集 codex）
  dialogues.json     # 可选：触摸、问候、作息与生活台词池
  anims/             # 透明 VP9 .webm 动作视频
  hitmasks/          # 256×256 合并 alpha 碰撞掩码 .png
  sprites/           # 可选：静态图与主题自定义光标/徽章
```

### 关键字段约定

- `id` 与目录名一致，仅允许 ASCII 字母、数字、`_`、`-`。推荐画布 `600×600`。
- 每个视频动作包含 `video`、`hitmask`（相对路径、正斜线），可选 `label`、`category`（`core` / `signature` / `easter_egg`）、`anchor`（`center` / `left_edge` / `right_edge` / `bottom_edge`）、`facing`（`left` / `right`）、`loop`、`menuVisible` 与单动作覆盖热区 `zones`。
- 热区使用未镜像画布归一化 `[xMin, yMin, xMax, yMax]`（`0~1`），支持 `special` / `tail` / `head` / `belly`，按 `special > tail > head > belly > 普通身体` 判定。
- 运行时热重载每 2 秒检查当前皮肤清单、台词与 `life.json` 变更；用户的灵魂自定义覆写隔离存储在 `%USERPROFILE%\.mochidesk\life_overrides\`，不反向修改皮肤包文件。

## 3. 本机插件桥（MochiBridge）

默认关闭，在控制台「常规与快捷键 → 开发者高级区」手动开启。开启后仅监听 `127.0.0.1` 随机/指定端口并写入 `%USERPROFILE%\.mochidesk\bridge.json`（含 Bearer Token，关闭或退出自动清理）。完整 HTTP/SSE 契约与 Python/Node 零依赖 SDK 见 [scripts/sdk/README.md](scripts/sdk/README.md)。
