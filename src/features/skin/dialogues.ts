import type { DialogueBook, DialogueCategory, LifeEvent } from '../../types/pet';

// 内置兜底台词库
const FALLBACK_DIALOGUES: DialogueBook = {
  startup_greeting: ['开机上线！我已就位，今天也请多指教～', '来啦，今天也一起过吧。', '给我留个小角落就好。', '刚好赶上，今天从哪儿开始？'],
  touch_special: ['咦，你找到这里了！', '这里有点怕痒。', '这可是我的秘密开关。', '轻轻碰一下就好啦。'],
  touch_head: ['哇～摸头超舒服！星光能量 +10✨', '再往左一点……对，就是这儿。', '嘿嘿，手心暖烘烘的。', '头发要被你揉乱啦。'],
  touch_angry: ['喂！别一直戳人家啦！我可是有脾气的！💢', '停一下，我真的要生气了。', '让我自己待一会儿！', '都说了这里不许戳。'],
  poke_body: ['哎呀，痒痒的！有事吩咐我吗～', '嗯？叫我吗？', '轻点儿，我听得见。', '被你戳了个正着。'],
  privacy_on: ['非礼勿视！我把眼睛捂紧啦，绝对不偷看密码～', '好，我转过去。', '眼睛闭好啦，放心吧。', '等你好了再叫我。'],
  combo_milestone: ['哇塞！{combo} 连击达成！你的键盘在冒星光啦✨', '已经 {combo} 下啦！', '数到 {combo} 了，厉害。', '第 {combo} 下，接住！'],
  cpu_high: ['救命！CPU 都飙到 {cpu}% 了，快拿平底锅出来煎蛋啦！', 'CPU 到 {cpu}% 啦，忙坏了。', '处理器正忙，{cpu}% 了。', '风扇要起飞啦，CPU {cpu}%。'],
  ram_high: ['头好晕……内存已经吃掉 {ram}% 啦，脑袋要装不下咯！', '内存用了 {ram}%，有点挤。', '内存到 {ram}% 啦。', '这么多东西，内存都用到 {ram}% 了。'],
  slacking_caught: ['哼哼，摸鱼超过 15 分钟咯～我已经掏出小本本记账啦！', '这段休息还挺长的嘛。', '偷偷歇一会儿？算我一个。', '休息够了吗？'],
  coding_cheer: ['哇，专注编码这么久了！歇半分钟眺望一下远处吧✨', '写了好久呀，看看窗外吧。', '辛苦啦，松一松肩膀。', '我帮你守着，去喝口水吧。'],
  meal_time: ['干饭时间到！别饿着肚子写代码，快去吃顿好吃的吧🍚', '饭点到啦，我都饿了。', '今天吃什么呀？', '手上的事先放放，吃饭啦。'],
  late_night: ['呼啊……都这么晚啦，快保存进度钻被窝吧💤', '眼睛快睁不开了，早点睡吧。', '夜深了，明天再继续？', '该收工啦，晚安。'],
  wake_up: ['呜哇……干嘛突然吵醒人家啦，我还抱着枕头呢！', '嗯……我睡了多久？', '醒了醒了，在呢。', '刚才做了个好梦。'],
  agy_thinking: ['反重力正在翻小本本认真分析架构中…', '反重力在琢磨呢。', '反重力还在理思路。', '等一下，反重力在想办法。'],
  agy_coding: ['反重力开始哐哐写代码啦✨', '反重力在动笔啦。', '反重力正在改代码。', '开始写了，再等等。'],
  agy_running: ['捧脸紧张期待！终端命令正在执行中…', '命令跑起来了。', '终端忙起来啦。', '正在执行，等个结果吧。'],
  agy_done: ['搞定啦🎉 反重力已经完成任务，快切回去查看！', '反重力收工啦！', '任务完成，可以看看啦。', '有结果了，回去瞧瞧？'],
  agy_error: ['呜哇，平底锅冒烟啦！命令好像报错了～', '好像出错了，看看终端吧。', '命令没跑通呢。', '遇到点麻烦，回来看看？'],
  edge_peek: ['哼、我才不是躲在边边偷看你呢！', '从这里也能看见你。', '让我躲一小会儿。', '探个头，没打扰你吧？'],
  pomodoro_start: ['25 分钟番茄专注启动！这段时间不许偷懒哦🍅', '开始啦，25 分钟后见。', '专心一会儿，我来计时。', '接下来 25 分钟，安静陪你。'],
  pomodoro_done: ['叮铃铃～25 分钟到啦！快起身喝口水休息一下✨', '时间到，休息一下吧。', '这一轮结束啦！', '专注结束，起来走两步？'],
  feed_hover: ['要投喂给我吃吗？快松手呀！', '让我尝一口？', '准备好接住啦。', '这是给我的吗？'],
  feed_drop: ['啊呜！{name} ({size}) 味道真不错，谢谢投喂～', '接住了，{name}！', '一口吃掉 {size}，好满足。', '谢谢你送来的 {name}。'],
  sedentary_care: ['已经连续活跃 60 分钟啦！快起身喝口水、甩甩脖子哦～', '坐了好久，活动一下？', '起来伸个懒腰吧。', '去倒杯水，顺便走一走。'],
  pet_rub: ['呼噜呼噜……再多蹭蹭嘛，超舒服～', '好舒服，别急着松手。', '再揉两下嘛。', '唔……要睡着啦。'],
  dizzy_shake: ['呜哇……屏幕在转圈圈，我要晕成蚊香啦！', '先停一下，我站不稳啦。', '怎么有两个你？', '好晕，让我缓一缓。'],
  reminder_set: ['小本本记好啦！到点一定蹦起来喊你～', '记下啦，到时候叫你。', '好，交给我吧。', '到点我来提醒你。'],
  shelf_saved: ['已经收好啦。', '放进桌面小口袋啦。', '我先帮你收好。', '东西在口袋里，随时来拿。'],
  touch_poke_warn: ['喂！别乱戳奇奇怪怪的地方啦～', '再戳一下我真要翻脸咯！💢', '有点疼，轻一点。', '再戳就不理你啦。'],
  touch_soothe: ['哼、算你识相会哄我……这次就原谅你啦～', '好啦，和好了。', '嗯，这次就算了。', '看在你这么温柔的份上，原谅你。'],
  idle_peek: ['还在吗？我来悄悄看一眼～', '我来看看你在不在。', '有人吗？', '嘿，找到你啦。'],
  work_companion: ['安静陪你推进度中～累了记得喝口小温水哦。', '你忙你的，我在旁边。', '我会小声一点。', '慢慢来，我陪着呢。'],
};

let character: Partial<DialogueBook> = {};
// Draw without replacement, and keep the last two choices across refills.
const history = new Map<string, { recent: string[]; remaining: string[] }>();
function draw(key: string, pool: string[], random = Math.random) {
  const state = history.get(key) ?? { recent: [], remaining: [] };
  const unique = [...new Set(pool)];
  state.remaining = state.remaining.filter(line => unique.includes(line));
  if (!state.remaining.length) state.remaining = unique;
  let choices = state.remaining.filter(line => !state.recent.includes(line));
  if (!choices.length) choices = state.remaining.filter(line => line !== state.recent[0]);
  if (!choices.length) choices = unique.filter(line => line !== state.recent[0]);
  const next = choices[Math.floor(random() * choices.length)] ?? unique[0] ?? '';
  state.remaining = state.remaining.filter(line => line !== next);
  state.recent = [next, ...state.recent.slice(0, 1)];
  history.set(key, state);
  return next;
}
export function pickLifeLine(event: LifeEvent, random = Math.random) {
  const fallback = event === 'stretch' ? 'sedentary_care' : event === 'rest' ? 'coding_cheer'
    : ['media', 'game', 'peek_caught', 'startle'].includes(event) ? undefined : 'startup_greeting';
  for (const pool of [character[`life_${event}`], fallback && character[fallback]]) {
    if (!Array.isArray(pool)) continue;
    const lines = pool.filter(line => typeof line === 'string' && line.trim() && !/[{}]/.test(line));
    if (!lines.length) continue;
    return draw('life_' + event, lines, random);
  }
}

let cachedBook: DialogueBook = FALLBACK_DIALOGUES;
export function installDialogues(book: (Partial<DialogueBook> & { screen_squish_peek?: string[] }) | null) {
  character = book ?? {};
  history.clear();
  cachedBook = { ...FALLBACK_DIALOGUES };
  for (const category of Object.keys(FALLBACK_DIALOGUES) as DialogueCategory[]) {
    const lines = book?.[category] ?? (category === 'idle_peek'
      ? book?.screen_squish_peek : undefined);
    if (Array.isArray(lines) && lines.length && lines.every(line => typeof line === 'string' && line.trim())) {
      cachedBook[category] = lines;
    }
  }
}

/** 按场景随机抽取一句台词并替换变量占位符。 */
export function pickDialogue(
  category: DialogueCategory,
  vars?: Record<string, string | number>,
  custom?: string,
  displayedPose?: string,
): string {
  if (displayedPose && ['poke_body', 'touch_head', 'pet_rub', 'touch_special'].includes(category)) {
    const key = (`pose_touch:${displayedPose}`) as const;
    const pool = character[key];
    const valid = Array.isArray(pool) && pool.filter(s => typeof s === 'string' && s.trim());
    if (valid && valid.length) return draw(key, valid);
  }
  if (category === 'touch_special' && !character.touch_special?.length && character.touch_head?.length) category = 'touch_head';
  const pool = cachedBook[category];
  const lines = Array.isArray(pool) && pool.length > 0 ? pool : FALLBACK_DIALOGUES[category];
  const variants = custom && character[category]?.length ? [custom, ...lines] : custom ? [custom] : lines;
  let line = draw(category, variants);
  if (vars) {
    for (const [key, value] of Object.entries(vars)) {
      line = line.replaceAll(`{${key}}`, String(value));
    }
  }
  return line;
}
