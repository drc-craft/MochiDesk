import type { Life, Overrides, Preset } from '../interaction/lifeDirector';

export type Field = Exclude<keyof Preset, 'example_dialogues' | 'name' | 'persona_prompt' | 'touch_lines'>;
export const fields: [Field, string, number?, number?, number?, number?][] = [
  ['idle_wait_seconds', '发呆等待（秒）', 1, 3600, 5, 120],
  ['poke_window_seconds', '连戳窗口（秒）', 1, 60, 2, 15],
  ['warn_hits', '警告次数', 1, 49, 1, 10],
  ['angry_hits', '炸毛次数', 2, 50, 2, 10],
  ['grudge_minutes', '记仇时间（分钟）', 0, 1440, 0, 15],
  ['head_pat_comfort', '摸头能哄好'],
  ['roam_cooldown_minutes', '漫游冷却（分钟）', 1, 1440, 1, 60],
  ['allow_roam', '自主漫游'],
  ['late_night_sleep', '深夜打盹（0–5 点）'],
  ['greeting_enabled', '开场与重逢问候'],
  ['break_reminders', '久坐提醒（90 分钟）'],
  ['daily_rhythm', '平行小日子'],
  ['presence_enabled', '切换应用时偶尔搭话'],
  ['ide_do_not_disturb', 'IDE 免打扰'],
  ['ai_proactive', 'AI 主动搭话'],
  ['ai_interval_minutes', '主动间隔（分钟）', 5, 1440, 5, 120],
  ['mute_audio', '静音'],
  ['stay_quiet', '安静模式'],
];

export function withDailyOff(life: Life): Life {
  return withDaily(life, false);
}

export function withDaily(life: Life, enabled: boolean): Life {
  const id = life.active_preset;
  return { ...life, presets: { ...life.presets, [id]: { ...life.presets[id],
    greeting_enabled: enabled, break_reminders: enabled, daily_rhythm: enabled, presence_enabled: enabled,
  } } };
}

export function changeField(p: Preset, key: Field, value: number | boolean) {
  const next = { ...p, [key]: value };
  if (key === 'warn_hits' && next.warn_hits >= next.angry_hits) next.angry_hits = Math.min(50, next.warn_hits + 1);
  if (key === 'angry_hits' && next.angry_hits <= next.warn_hits) next.warn_hits = Math.max(1, next.angry_hits - 1);
  if (key === 'stay_quiet' && value) next.ai_proactive = false;
  if (key === 'ai_proactive' && value) next.stay_quiet = false;
  return next;
}

export function overrides(base: Life, draft: Life): Overrides {
  const patch: Overrides = {};
  if (base.active_preset !== draft.active_preset) patch.active_preset = draft.active_preset;
  for (const [id, preset] of Object.entries(draft.presets)) {
    const diff = Object.entries(preset).filter(([k, v]) => JSON.stringify(base.presets[id][k as keyof Preset]) !== JSON.stringify(v));
    if (diff.length) (patch.presets ??= {})[id] = Object.fromEntries(diff);
  }
  if (JSON.stringify(base.routines) !== JSON.stringify(draft.routines)) patch.routines = draft.routines;
  if (JSON.stringify(base.lorebook) !== JSON.stringify(draft.lorebook)) patch.lorebook = draft.lorebook;
  if (JSON.stringify(base.codex ?? []) !== JSON.stringify(draft.codex ?? [])) patch.codex = draft.codex ?? [];
  return patch;
}

const valid = (s: string, limit = 500) => !!s.trim() && [...s].length <= limit;
const within = (n: number, min: number, max: number) => Number.isInteger(n) && n >= min && n <= max;

export function validateDraft(life: Life) {
  for (const p of Object.values(life.presets)) {
    if (!valid(p.name) || [...(p.persona_prompt ?? '')].length > 2000) return '名称需为 1–500 字，人设最多 2000 字';
    const pairs = p.example_dialogues ?? [];
    if (pairs.length > 10 || pairs.some(pair => !valid(pair.user, 120) || !valid(pair.assistant, 120)))
      return p.name + ' · 示范对话最多 10 组，每句需填写 1–120 字';
    if (p.warn_hits >= p.angry_hits) return p.name + ' · 炸毛次数必须大于警告次数';
    if (p.ai_proactive && p.stay_quiet) return p.name + ' · 安静模式与主动搭话互斥';
    for (const [key, label, min, max] of fields) {
      if (min !== undefined && max !== undefined && !within(Number(p[key]), min, max)) return p.name + ' · ' + label + '须为整数 ' + min + '–' + max;
    }
  }
  if ((life.codex?.length ?? 0) > 40) return '关键词设定集最多 40 条';
  for (const [i, e] of (life.codex ?? []).entries()) {
    const a = e.suggest;
    const pool = a && life.intents[a.intent]?.pose_ids;
    if (!valid(e.title, 60) || !valid(e.content, 400) || !within(e.triggers.length, 1, 12)
        || e.triggers.some(t => !valid(t, 32)) || (e.enabled !== undefined && typeof e.enabled !== 'boolean')
        || (a && (!pool || (a.pose_id !== undefined && !pool.includes(a.pose_id)))))
      return '设定 ' + (i + 1) + ' · 请检查标题（1–60 字）、内容（1–400 字）、关键词（1–12 个，每个 1–32 字）与动作';
  }
  for (const [i, entry] of life.lorebook.entries()) {
    if (!Object.keys(entry.when).length || !valid(entry.note)) return '词条 ' + (i + 1) + ' 需选择条件并填写 1–500 字背景';
  }
  const names = new Set<string>();
  for (const [i, r] of life.routines.entries()) {
    const label = '剧本 ' + (i + 1) + ' · ';
    if (!valid(r.name) || names.has(r.name.trim())) return label + '名称需为 1–500 字且不能重复';
    names.add(r.name.trim());
    if (!Object.keys(r.when).length) return label + '请至少选择一个条件';
    if (!within(r.cooldown_minutes, 5, 1440)) return label + '冷却时间为 5–1440 整分钟';
    if (!within(r.steps.length, 2, 8)) return label + '需要 2–8 步';
    if (r.steps.some(s => !within(s.duration_seconds, 1, 120) || (s.line !== undefined && !valid(s.line, 60))))
      return label + '每步停留 1–120 整秒，短句最多 60 字且不能全为空格';
    if (r.steps.reduce((sum, s) => sum + s.duration_seconds, 0) > r.cooldown_minutes * 60)
      return label + '总时长不能超过冷却时间';
  }
}
