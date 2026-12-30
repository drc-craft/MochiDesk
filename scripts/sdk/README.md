# MochiBridge v2

在控制台开启 MochiBridge。SDK 只使用 Python 3.9+ 标准库或 Node 18+ 内置 API，无需安装包。在本目录运行以下示例，或把对应 SDK 文件复制到插件旁边。两者都从 `~/.mochidesk/bridge.json` 读取端口和令牌，直连 127.0.0.1。发现文件仍为 version 1。请勿分享该文件。重置令牌或重启后需重新创建客户端和订阅。

```python
from mochi_sdk import Mochi

m = Mochi()
a = next(p for p in m.actors() if not p["busy"])
with m.lease([a["id"]]) as key:
    m.move(a["id"], a["rect"]["x"] + 40, a["rect"]["y"], key)
    m.act(a["id"], text="坐好啦！", pose_id=a["poses"][0])
for event in m.events():
    if event["type"] == "touch":
        print(event["actor"], event["kind"])
```

```js
import { Mochi } from './mochi-sdk.mjs';

const m = new Mochi();
const a = (await m.actors()).find(p => !p.busy);
if (a) await m.lease([a.id], async (key, signal) => {
  await m.move(a.id, a.rect.x + 40, a.rect.y, key);
  signal.throwIfAborted();
  await m.act({ actor: a.id, pose_id: a.poses[0], text: '坐好啦！' });
});
for await (const event of m.events()) console.log(event);
```

## HTTP 契约

- 所有请求需 `Authorization: Bearer <token>`，不接受 Origin。POST 使用 JSON、Content-Length，最多 16 KiB，所有角色共享 1 秒滑动窗口，最多 20 次写入，心跳也计入。409 表示隐私、忙碌或租约冲突，422 表示参数无效，429 表示限流。
- `GET /v1/state` 顶层 id 仍是主宠皮肤。actors 中 id 是 main 或 pet-2/3/4，另含 skin、name、preset、poses、busy、rect 和 scale。rect 为窗口左上角 x/y 和 width/height，全部为物理像素，可为负坐标。scale 是每 CSS 像素对应的物理像素数。
- `POST /v1/act` 至少提供 text（1～200 字）或 pose_id（取自该角色 poses），可选 actor（默认 main）、tone（happy/system/sleep/poke/angry）、duration_ms（500～10000）、speak（默认 false）。旧 say、pose 也可指定 actor。note 仍只写主宠情景记录。accepted 表示已投递，交互可中断，语音由主宠单飞，忙时跳过。
- `POST /v1/lease` 发送 `{"actors":["main","pet-2"],"ttl_ms":15000}` 获取 lease_id。续期带回 lease_id，释放再加 release 为 true。TTL 为 500～30000 ms，SDK 默认 15 秒，每 1/3 TTL 续期，离开作用域时尝试释放，失败由超时兜底。长任务应检查 Node 回调的 signal，Python 在退出作用域时报告心跳错误。重置令牌和停桥会清空租约。
- `POST /v1/move` 需要 actor、lease_id、整数 x/y。按当前显示器工作区夹紧，不跨屏。租约暂停自主活动，仍礼让拖拽和隐私。释放后保留新位置。
- `GET /v1/events` 订阅 SSE。触摸示例为 `{"type":"touch","actor":"pet-2","kind":"head"}`，kind 限 head、poke、angry、comfort。隐私时不推送。
