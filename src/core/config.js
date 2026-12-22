/**
 * Configuration schema, provider presets, ASR presets, and prompt templates.
 */

export const STORAGE_KEY = 'bili_ai_summary_config_v1';
export const CACHE_KEY = 'bili_ai_summary_cache_v3';
export const MAX_CACHE_ITEMS = 20;

export const PROVIDER_PRESETS = {
  deepseek: {
    id: 'deepseek',
    label: 'DeepSeek',
    protocol: 'openai',
    baseUrl: 'https://api.deepseek.com/v1',
    model: 'deepseek-v4-flash',
    keyPlaceholder: 'sk-...',
  },
  openai: {
    id: 'openai',
    label: 'OpenAI',
    protocol: 'openai',
    baseUrl: 'https://api.openai.com/v1',
    model: 'gpt-4o-mini',
    keyPlaceholder: 'sk-...',
  },
  siliconflow: {
    id: 'siliconflow',
    label: '硅基流动 SiliconFlow',
    protocol: 'openai',
    baseUrl: 'https://api.siliconflow.cn/v1',
    model: 'Qwen/Qwen2.5-72B-Instruct',
    keyPlaceholder: 'sk-...',
  },
  gemini: {
    id: 'gemini',
    label: 'Google Gemini',
    protocol: 'gemini',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
    model: 'gemini-2.5-flash',
    keyPlaceholder: 'AIza...',
  },
  anthropic: {
    id: 'anthropic',
    label: 'Anthropic Claude',
    protocol: 'anthropic',
    baseUrl: 'https://api.anthropic.com/v1',
    model: 'claude-3-5-sonnet-20241022',
    keyPlaceholder: 'sk-ant-...',
  },
  openrouter: {
    id: 'openrouter',
    label: 'OpenRouter',
    protocol: 'openai',
    baseUrl: 'https://openrouter.ai/api/v1',
    model: 'google/gemini-2.5-flash',
    keyPlaceholder: 'sk-or-...',
  },
  ollama: {
    id: 'ollama',
    label: '本地 Ollama',
    protocol: 'openai',
    baseUrl: 'http://127.0.0.1:11434/v1',
    model: 'qwen2.5:7b',
    keyPlaceholder: '可选（本地一般留空）',
  },
  custom: {
    id: 'custom',
    label: '自定义 OpenAI 兼容',
    protocol: 'openai',
    baseUrl: '',
    model: '',
    keyPlaceholder: '输入你的 API Key',
  },
};

export const ASR_PRESETS = {
  deepseek: {
    id: 'deepseek',
    label: 'DeepSeek ASR（默认，自动转 WAV 切片）',
    protocol: 'deepseek',
    baseUrl: 'https://api.deepseek.com/v1',
    model: 'deepseek-asr',
  },
  openai: {
    id: 'openai',
    label: 'OpenAI Whisper',
    protocol: 'openai',
    baseUrl: 'https://api.openai.com/v1',
    model: 'whisper-1',
  },
  groq: {
    id: 'groq',
    label: 'Groq Whisper（速度快）',
    protocol: 'openai',
    baseUrl: 'https://api.groq.com/openai/v1',
    model: 'whisper-large-v3-turbo',
  },
  siliconflow: {
    id: 'siliconflow',
    label: '硅基流动 SenseVoice（中文佳）',
    protocol: 'openai',
    baseUrl: 'https://api.siliconflow.cn/v1',
    model: 'FunAudioLLM/SenseVoiceSmall',
  },
  custom: {
    id: 'custom',
    label: '自定义 Whisper 兼容接口',
    protocol: 'openai',
    baseUrl: '',
    model: '',
  },
};

export const SUMMARY_MODES = [
  { id: 'concise', label: '精炼总结', short: '精炼' },
  { id: 'bililens', label: 'BiliLens 深度', short: '深度' },
  { id: 'study', label: '学习笔记', short: '笔记' },
];

export const DEFAULT_CONFIG = {
  provider: 'deepseek',
  protocol: 'openai',
  baseUrl: 'https://api.deepseek.com/v1',
  apiKey: '',
  model: 'deepseek-v4-flash',
  temperature: 0.3,
  maxTokens: 0,
  maxTokensUserSet: false,
  defaultMode: 'concise',
  preferSubtitleLang: 'auto', // auto | ai-zh | zh-CN | en
  includeDanmaku: true,
  asrMode: 'cloud', // off | cloud | local
  asrPreset: 'deepseek',
  asrProtocol: 'deepseek',
  asrBaseUrl: 'https://api.deepseek.com/v1',
  asrApiKey: '',
  asrModel: 'deepseek-asr',
  asrConfigUserSet: false,
  localBridgeUrl: 'http://127.0.0.1:18765',
  maxAudioMB: 24,
  customPrompt: '',
  autoCollapse: false,
  maxTranscriptChars: 24000,
};

export function mergeConfig(saved) {
  const base = { ...DEFAULT_CONFIG };
  if (!saved || typeof saved !== 'object') return base;
  for (const key of Object.keys(DEFAULT_CONFIG)) {
    if (saved[key] !== undefined && saved[key] !== null) {
      base[key] = saved[key];
    }
  }
  // Auto-migrate legacy default maxTokens=2048 to 0 (unlimited/provider default)
  // so thinking models don't truncate mid-sentence.
  if (!saved.maxTokensUserSet && Number(saved.maxTokens) === 2048) {
    base.maxTokens = 0;
  }
  // Auto-migrate legacy default asrMode='off' to DeepSeek Cloud ASR
  if (!saved.asrConfigUserSet && saved.asrMode === 'off') {
    base.asrMode = 'cloud';
    base.asrPreset = 'deepseek';
    base.asrProtocol = 'deepseek';
    base.asrBaseUrl = 'https://api.deepseek.com/v1';
    base.asrModel = 'deepseek-asr';
  }
  return base;
}

export function normalizeBaseUrl(url) {
  return String(url || '').trim().replace(/\/+$/, '');
}

export function validateLlmConfig(config) {
  const baseUrl = normalizeBaseUrl(config.baseUrl);
  const model = String(config.model || '').trim();
  const apiKey = String(config.apiKey || '').trim();
  if (!baseUrl) {
    return { ok: false, message: '请先在设置中填写 API Base URL' };
  }
  if (!model) {
    return { ok: false, message: '请先在设置中填写模型名称（Model）' };
  }
  const isLocal = /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?(\/|$)/i.test(baseUrl);
  if (!apiKey && !isLocal && config.provider !== 'ollama') {
    return { ok: false, message: '请先在设置中填写 API Key' };
  }
  return { ok: true, message: '' };
}
