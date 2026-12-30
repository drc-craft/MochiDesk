import type { Mood } from './lifeDirector';
import type { PetStateKey } from '../../types/pet';

type Response = [RegExp, PetStateKey, string[], string, string, string, string];
const replies: Response[] = [
  [/早安|早上好|^早[呀啊！!~]*$/, 'touch_happy', ['comfort', 'idle_happy'],
    '早。闹钟响第三遍的时候，我就醒了。', '早呀，给你留了半边热乎乎的被窝。', '早，今天居然是你先开机。', '早。慢慢醒。'],
  [/晚安|睡觉|困了/, 'sleepy_yawn', ['sleep', 'sleep_cushion'],
    '晚安。我再盯一会儿天花板就睡。', '晚安，枕头往我这边挪一点嘛。', '晚安，今晚别在梦里加班。', '晚安。明天见。'],
  [/累|难过|烦|丧|崩溃|不开心/, 'touch_happy', ['comfort', 'happy_tail_hug'],
    '那今天先欠着。靠过来点，我又没说不让。', '我把毯子摊好啦，咱俩挤挤。', '谁把你累成这样了？名字给我，我记一下。', '累了就停。我在。'],
  [/饿|吃饭|干饭|米饭/, 'eat_rice', ['big_rice_feast', 'eat_rice', 'snack_drink'],
    '分你半碗。说好了，锅巴归我。', '我也饿啦，咱们点两份好不好。', '终于有个需求我俩意见一致了。', '先吃。饭热着。'],
  [/摸鱼|偷懒|摆烂/, 'idle_stand', ['float_tube_chill', 'sit_phone'],
    '我望风，换班的时候叫我。', '带我一个，我已经躺好啦。', '这活儿你倒是熟练。往边上挪点。', '休息一轮。'],
  [/代码|bug|报错|编程/i, 'work_notebook', ['think_r1', 'work_notebook'],
    '先看第一条报错。后面那串可能都在跟着起哄。', '我们先找找，哪一步开始不对劲的呀。', '先复现，别让它有机会装无辜。', '缩小输入，复现一次。'],
  [/可爱|真棒|厉害|聪明|好看|喜欢你|夸/, 'sweet_reject', ['tail_hug_shy_sit', 'comfort'],
    '声音太小了。刚才那句再来一遍。', '再夸我可就要黏上来啦。', '眼光不错，保持住。', '嗯。挺开心的。'],
  [/戳|摸摸|尾巴/, 'touch_angry', ['warn', 'shy'],
    '只许一下，你这手指怎么还带连发的。', '轻一点嘛，我怕痒。', '手指闲着可以去敲回车。', '轻点。'],
  [/歌|音乐|耳机/, 'pose_music_chill', ['music_chill', 'music_groove'],
    '左耳给你，副歌别切。', '分我一只耳机嘛，我保证小声跟唱。', '这次你选歌，我保留切歌权。', '听完这一首。'],
  [/.*/, 'touch_happy', ['comfort', 'idle_happy'],
    '嗯，听着呢。刚才走神了一小下。', '我在呀，再挨近一点听你讲。', '接着说，瓜子我都抓好了。', '嗯，我在听。'],
];

export function offlineReply(text: string, preset = 'classic', mood: Mood = 'calm') {
  const [, sprite, intents, classic, relaxed, aloof, focus] = replies.find(([pattern]) => pattern.test(text))!;
  const line = preset === 'focus' ? focus : preset === 'aloof' ? aloof : preset === 'relaxed' ? relaxed : classic;
  if (mood === 'angry') return { text: '还没消气呢。' + line, sprite: 'touch_angry' as const, intents: ['angry'] };
  return { text: (mood === 'warned' ? '先别戳。' : '') + line, sprite, intents };
}
