import { fields } from './lifeDraft.ts';
import type { CodexEntry, Example, Life, Preset } from '../interaction/lifeDirector';

type Fields = Record<string, unknown>;
const object = (v: unknown): Fields => v && typeof v === 'object' && !Array.isArray(v) ? v as Fields : {};
const clean = (v: unknown) => typeof v === 'string' ? v.trim() : '';
function clip(v: unknown, max: number) {
  // At most two UTF-16 units per code point; avoid expanding megabytes of discarded text.
  const chars = [...clean(v).slice(0, max * 2 + 1)];
  if (chars.length <= max) return chars.join('');
  const prefix = chars.slice(0, max).join('');
  const end = Math.max(...['。', '！', '？', '\n', '. '].map(c => prefix.lastIndexOf(c)));
  return (end > prefix.length * .8 ? prefix.slice(0, end + 1) : prefix).trim();
}

function stripNotes(text: string) {
  return text.replace(/\[\s*(?:system\s+note|ooc)\s*[:：][^\]]*\]/gi, '').trim();
}

function examples(raw: string, dialogue: (v: unknown) => string) {
  const pairs: Example[] = [];
  for (const scene of raw.split(/<START>/i)) {
    if (pairs.length >= 10) break;
    const parts = scene.split(/^\s*(\{\{(?:user|char)\}\}|<USER>|<BOT>)\s*[:：]\s*/gim);
    let user = '';
    for (let j = 1; j < parts.length && pairs.length < 10; j += 2) {
      const text = clip(dialogue(parts[j + 1]), 120);
      if (/user/i.test(parts[j])) user = text;
      else {
        if (user && text) pairs.push({ user, assistant: text });
        user = '';
      }
    }
  }
  return pairs;
}

export function parseCharacterCard(value: unknown) {
  const root = object(value);
  const data = object(root.data ?? root);
  const entries = object(data.character_book).entries ?? data.entries;
  const preset: Partial<Preset> = {};
  const behavior = object(object(data.extensions).mochidesk);
  const nativeCard = root.spec === 'chara_card_v2' && behavior.version === 1 && !data.entries;
  const name = data.entries ? '' : clip(stripNotes(clean(data.name)), 500);
  const dialogue = (v: unknown) => stripNotes(clean(v))
    .replace(/\{\{user\}\}|<USER>/gi, '你')
    .replace(/\{\{char\}\}|<BOT>/gi, () => name || '我');
  if (!data.entries && (data.description || data.personality || data.scenario || data.mes_example ||
      root.spec === 'chara_card_v3' || root.spec === 'chara_card_v2')) {
    if (name) preset.name = name;
    // Only import recognized behavior fields, never arbitrary keys from a card extension.
    if (nativeCard) {
      for (const [key, , min, max] of fields) {
        const value = behavior[key];
        if (typeof value === 'boolean' && min === undefined) Object.assign(preset, { [key]: value });
        if (typeof value === 'number' && Number.isInteger(value) && min !== undefined && max !== undefined
            && value >= min && value <= max) Object.assign(preset, { [key]: value });
      }
      const lines = object(behavior.touch_lines);
      preset.touch_lines = {};
      for (const key of ['poke','warn','angry','grudge','comfort','head','belly','tail','special'] as const) {
        if (typeof lines[key] === 'string') preset.touch_lines[key] = clip(dialogue(lines[key]), 60);
      }
      preset.persona_prompt = '';
      preset.example_dialogues = [];
    }
    const sections = [data.description, data.personality, data.scenario].map(dialogue).filter(Boolean);
    let room = 2000 - Math.max(0, sections.length - 1);
    // Reserve space for shorter sections even when the description is very long.
    const lengths = sections.map(s => [...s.slice(0, 4001)].length);
    const limits = lengths.slice();
    const order = lengths.map((_, i) => i).sort((a, b) => lengths[a] - lengths[b]);
    order.forEach((i, n) => {
      limits[i] = Math.min(lengths[i], Math.floor(room / (order.length - n)));
      room -= limits[i];
    });
    if (sections.length) preset.persona_prompt = sections.map((s, i) => clip(s, limits[i])).join('\n');
    const pairs = examples(stripNotes(clean(data.mes_example)), dialogue);
    if (pairs.length) preset.example_dialogues = pairs;
  }
  const codex: CodexEntry[] = [];
  for (const raw of Array.isArray(entries) ? entries : Object.values(object(entries))) {
    const e = object(raw);
    const keys = e.keys ?? e.key;
    const triggers = Array.isArray(keys) ? keys.map(dialogue).filter(Boolean).slice(0, 12).map(k => clip(k, 32)) : [];
    const content = clip(dialogue(e.content), 400);
    if (!triggers.length || !content) continue;
    const action = object(object(object(e.extensions).mochidesk).suggest);
    const suggest = typeof action.intent === 'string' ? {
      intent: action.intent, ...(typeof action.pose_id === 'string' ? { pose_id: action.pose_id } : {}),
    } : undefined;
    codex.push({ ...(suggest && { suggest }), title: clip(dialogue(e.name) || dialogue(e.comment) || triggers[0], 60),
      triggers, content, enabled: e.enabled !== false && e.disable !== true });
    if (codex.length === 40) break;
  }
  if (!codex.length && !preset.persona_prompt && !preset.example_dialogues)
    throw Error('没有可导入的人设、示范对话或关键词设定');
  return { preset, codex, replaceBook: !!codex.length || (nativeCard && Array.isArray(entries) && !entries.length) };
}

export function exportCharacterCard(life: Life) {
  const preset = life.presets[life.active_preset];
  const { name, persona_prompt, example_dialogues, ...behavior } = preset;
  return {
    spec: 'chara_card_v2', spec_version: '2.0',
    data: {
      name, description: persona_prompt ?? '', personality: '', scenario: '', first_mes: '',
      mes_example: (example_dialogues ?? []).map(({ user, assistant }) =>
        '<START>\n{{user}}: ' + user + '\n{{char}}: ' + assistant).join('\n'),
      creator: 'MochiDesk', creator_notes: '', character_version: '1', tags: [],
      alternate_greetings: [], system_prompt: '', post_history_instructions: '',
      extensions: { mochidesk: { version: 1, ...behavior } },
      character_book: {
        extensions: {},
        entries: (life.codex ?? []).map(({ title, triggers, content, enabled, suggest }, index) => ({
          name: title, keys: triggers, content, enabled: enabled !== false, insertion_order: index,
          extensions: suggest ? { mochidesk: { suggest } } : {},
        })),
      },
    },
  };
}

export function cardDraft(life: Life, card: ReturnType<typeof parseCharacterCard>): Partial<Life> {
  const id = life.active_preset;
  const codex = card.codex.map(entry => {
    // Action ids belong to the exporting skin. Keep the lore when switching skins.
    const { suggest, ...text } = entry;
    if (!suggest) return entry;
    const pool = life.intents[suggest.intent]?.pose_ids;
    return pool && (!suggest.pose_id || pool.includes(suggest.pose_id)) ? entry : text;
  });
  return {
    presets: { ...life.presets, [id]: { ...life.presets[id], ...card.preset } },
    ...(card.replaceBook ? { codex } : {}),
  };
}

const decoder = new TextDecoder('utf-8', { fatal: true });
async function metadata(chunk: Uint8Array, international: boolean) {
  const end = chunk.indexOf(0);
  if (end < 0 || end > 79) return;
  const key = decoder.decode(chunk.subarray(0, end)).toLowerCase();
  if (key !== 'chara' && key !== 'ccv3') return;
  let pos = end + 1;
  let compressed = false;
  if (international) {
    compressed = chunk[pos++] === 1;
    if (chunk[pos++] !== 0) return;
    for (let i = 0; i < 2; i++) {
      pos = chunk.indexOf(0, pos) + 1;
      if (!pos) return;
    }
  }
  let payload: Uint8Array = chunk.subarray(pos);
  if (payload.length > 8_388_608) return;
  if (compressed) {
    const stream = new Blob([payload.slice()]).stream().pipeThrough(new DecompressionStream('deflate'));
    const reader = stream.getReader();
    const blocks: Uint8Array<ArrayBuffer>[] = [];
    let size = 0;
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      if ((size += value.length) > 8_388_608) { await reader.cancel(); return; }
      blocks.push(value);
    }
    payload = new Uint8Array(await new Blob(blocks).arrayBuffer());
  }
  const binary = atob(decoder.decode(payload));
  const card = parseCharacterCard(JSON.parse(decoder.decode(Uint8Array.from(binary, c => c.charCodeAt(0)))));
  return { key, card };
}

export async function readCharacterCard(file: Blob) {
  if (file.size > 32 * 1024 * 1024) throw Error('角色卡超过 32 MB');
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (![137,80,78,71,13,10,26,10].every((b, j) => bytes[j] === b))
    return parseCharacterCard(JSON.parse(decoder.decode(bytes)));
  const view = new DataView(bytes.buffer);
  let fallback;
  for (let pos = 8; pos + 12 <= bytes.length;) {
    const size = view.getUint32(pos);
    const type = decoder.decode(bytes.subarray(pos + 4, pos + 8));
    const start = pos + 8;
    pos += size + 12;
    if (pos > bytes.length) throw Error('PNG 数据不完整');
    if (type === 'IEND') break;
    if (type !== 'tEXt' && type !== 'iTXt') continue;
    const result = await metadata(bytes.subarray(start, start + size), type === 'iTXt').catch(() => undefined);
    if (result?.key === 'ccv3') return result.card;
    if (result) fallback = result.card;
  }
  if (!fallback) throw Error('PNG 中未找到可读的 chara 或 ccv3 角色卡');
  return fallback;
}
