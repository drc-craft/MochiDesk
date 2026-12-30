import type {
  AppConfig,
  MusicBadgeMode,
  MusicMode,
} from '../../types/pet';

export type SaveAppFn = (override?: Partial<AppConfig>, success?: (saved: AppConfig) => void) => Promise<void>;
export type FlashFn = (msg: string) => void;

export const RHYTHM_DEFAULTS = {
  musicMode: 'auto' as MusicMode,
  drumBpmThreshold: 135,
  musicEntryDelaySecs: 5.0,
  musicBadgeMode: 'hover' as MusicBadgeMode,
};

export const AI_GROUPS = {
  国际主流: [
    { id: 'openai', label: 'OpenAI', baseUrl: 'https://api.openai.com/v1', model: 'gpt-4o-mini' },
    { id: 'gemini', label: 'Gemini 兼容', baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai', model: '' },
    { id: 'claude', label: 'Claude · Anthropic 兼容 / 中转', baseUrl: 'https://api.anthropic.com/v1', model: '' },
    { id: 'grok', label: 'xAI Grok', baseUrl: 'https://api.x.ai/v1', model: '' },
    { id: 'groq', label: 'Groq', baseUrl: 'https://api.groq.com/openai/v1', model: '' },
    { id: 'mistral', label: 'Mistral', baseUrl: 'https://api.mistral.ai/v1', model: 'mistral-large-latest' },
    { id: 'router', label: 'OpenRouter', baseUrl: 'https://openrouter.ai/api/v1', model: '' },
  ],
  国内常用: [
    { id: 'deepseek', label: 'DeepSeek', baseUrl: 'https://api.deepseek.com/v1', model: 'deepseek-chat' },
    { id: 'siliconflow', label: 'SiliconFlow', baseUrl: 'https://api.siliconflow.cn/v1', model: 'Qwen/Qwen2.5-7B-Instruct' },
    { id: 'glm', label: '智谱 GLM', baseUrl: 'https://open.bigmodel.cn/api/paas/v4', model: '' },
    { id: 'kimi', label: '月之暗面 Kimi', baseUrl: 'https://api.moonshot.cn/v1', model: '' },
    { id: 'qwen', label: '阿里百炼 · 北京', baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1', model: 'qwen-plus' },
  ],
  本地模型: [
    { id: 'ollama', label: 'Ollama 本地', baseUrl: 'http://localhost:11434/v1', model: 'qwen2.5:7b' },
    { id: 'lmstudio', label: 'LM Studio', baseUrl: 'http://127.0.0.1:1234/v1', model: '' },
  ],
  自定义: [
    { id: 'custom', label: '自定义兼容', baseUrl: '', model: '' },
  ],
};
export const AI_PRESETS = Object.values(AI_GROUPS).flat();

export const PRESET_VOICES = [
  { value: 'diana', label: 'diana · 欢快元气' },
  { value: 'claire', label: 'claire · 温柔治愈' },
  { value: 'bella', label: 'bella · 热情活力' },
  { value: 'anna', label: 'anna · 沉稳知性' },
];
