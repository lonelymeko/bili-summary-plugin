const STORAGE_KEY = 'bili_ai_summary_config_v1';

const PRESETS = {
  deepseek: { protocol: 'openai', baseUrl: 'https://api.deepseek.com/v1', model: 'deepseek-v4-flash' },
  openai: { protocol: 'openai', baseUrl: 'https://api.openai.com/v1', model: 'gpt-4o-mini' },
  siliconflow: { protocol: 'openai', baseUrl: 'https://api.siliconflow.cn/v1', model: 'Qwen/Qwen2.5-72B-Instruct' },
  gemini: { protocol: 'gemini', baseUrl: 'https://generativelanguage.googleapis.com/v1beta', model: 'gemini-2.5-flash' },
  anthropic: { protocol: 'anthropic', baseUrl: 'https://api.anthropic.com/v1', model: 'claude-3-5-sonnet-20241022' },
  openrouter: { protocol: 'openai', baseUrl: 'https://openrouter.ai/api/v1', model: 'google/gemini-2.5-flash' },
  ollama: { protocol: 'openai', baseUrl: 'http://127.0.0.1:11434/v1', model: 'qwen2.5:7b' },
};

let currentConfig = {};

function el(id) {
  return document.getElementById(id);
}

chrome.storage.local.get([STORAGE_KEY], (res) => {
  currentConfig = res[STORAGE_KEY] || {
    provider: 'deepseek',
    protocol: 'openai',
    baseUrl: 'https://api.deepseek.com/v1',
    apiKey: '',
    model: 'deepseek-v4-flash',
    asrMode: 'cloud',
  };
  el('provider').value = currentConfig.provider || 'deepseek';
  el('baseUrl').value = currentConfig.baseUrl || '';
  el('apiKey').value = currentConfig.apiKey || '';
  el('model').value = currentConfig.model || '';
  el('asrMode').value = currentConfig.asrMode || 'cloud';
});

el('provider').addEventListener('change', (e) => {
  const p = PRESETS[e.target.value];
  if (p) {
    currentConfig.protocol = p.protocol;
    el('baseUrl').value = p.baseUrl;
    el('model').value = p.model;
  }
});

el('save').addEventListener('click', () => {
  const provider = el('provider').value;
  const preset = PRESETS[provider];
  const next = {
    ...currentConfig,
    provider,
    protocol: preset ? preset.protocol : currentConfig.protocol || 'openai',
    baseUrl: el('baseUrl').value.trim(),
    apiKey: el('apiKey').value.trim(),
    model: el('model').value.trim(),
    asrMode: el('asrMode').value,
    asrConfigUserSet: el('asrMode').value !== currentConfig.asrMode ? true : Boolean(currentConfig.asrConfigUserSet),
  };
  chrome.storage.local.set({ [STORAGE_KEY]: next }, () => {
    currentConfig = next;
    const msg = el('msg');
    msg.textContent = '配置已保存，已同步到 B 站页面！';
    msg.className = 'msg ok';
    setTimeout(() => {
      msg.className = 'msg';
    }, 2200);
  });
});
