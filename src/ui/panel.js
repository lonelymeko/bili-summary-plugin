/**
 * Bilibili AI Summary Shadow DOM UI panel & controller.
 * Shared identically by both Tampermonkey userscript and Chrome/Edge MV3 extension.
 */

import {
  PROVIDER_PRESETS,
  ASR_PRESETS,
  SUMMARY_MODES,
  CACHE_KEY,
  MAX_CACHE_ITEMS,
  mergeConfig,
  validateLlmConfig,
} from '../core/config.js';
import {
  parsePageContext,
  fetchVideoMetadata,
  fetchSubtitles,
  fetchDanmaku,
  fetchDashAudioInfo,
  downloadAudioBytes,
  formatTimestamp,
  exportSrt,
} from '../core/bilibili.js';
import {
  transcribeViaCloudAsr,
  transcribeViaLocalBridge,
  checkLocalBridgeHealth,
  isDeepSeekAsrConfig,
} from '../core/asr.js';
import {
  getSourceLabel,
  buildSummaryMessages,
  buildFollowupMessages,
  buildContinueMessages,
  streamChat,
  testConnection,
} from '../core/llm.js';
import { renderMarkdown, escapeHtml } from './markdown.js';

function seekBilibiliVideo(seconds) {
  const sec = Math.max(0, Number(seconds) || 0);
  const video = document.querySelector('.bpx-player-video-wrap video, .bpx-player-video-wrap bwp-video, video, bwp-video');
  if (video) {
    video.currentTime = sec;
    if (video.paused && typeof video.play === 'function') {
      video.play().catch(() => {});
    }
    return true;
  }
  const pageWin = typeof unsafeWindow !== 'undefined' ? unsafeWindow : window;
  if (typeof pageWin.player?.seek === 'function') {
    pageWin.player.seek(sec);
    return true;
  }
  return false;
}

function downloadTextFile(filename, text, mime = 'text/markdown;charset=utf-8') {
  const blob = new Blob([text], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function sanitizeFilename(name) {
  return String(name || 'bilibili-summary')
    .replace(/[\\/:*?"<>|]/g, '_')
    .slice(0, 80);
}

function detectDarkMode() {
  const root = document.documentElement;
  if (root.classList.contains('dark') || root.getAttribute('data-theme') === 'dark') {
    return true;
  }
  const bg = getComputedStyle(document.body || root).backgroundColor || '';
  const m = bg.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?\)/);
  if (m) {
    const alpha = m[4] !== undefined ? Number(m[4]) : 1;
    if (alpha === 0) return false;
    const lum = (Number(m[1]) * 299 + Number(m[2]) * 587 + Number(m[3]) * 114) / 1000;
    return lum < 100;
  }
  return false;
}

const QUICK_QUESTIONS = [
  '这个视频最值得看的核心论点是什么？',
  '有哪些可以反驳或有争议的地方？',
  '帮我挑出最省时间的跳看节点',
];

export function createSummaryApp(adapter, cssText) {
  const HOST_ID = 'bili-ai-summary-host';
  let hostEl = null;
  let shadow = null;
  let mountMode = 'sidebar'; // sidebar | floating
  let activeAbort = null;
  let qaAbort = null;
  let lastUrl = location.href;
  let config = null;
  let cache = {};
  let hydrationReady = false;
  let hydrationPromise = null;

  const state = {
    view: 'summary', // summary | transcript | settings
    collapsed: false,
    mode: 'concise',
    statusType: 'idle', // idle | info | ok | warn | err
    statusText: '',
    loading: false,
    ctx: null,
    bundle: null, // { meta, sourceType, segments, danmaku }
    summaryText: '',
    truncated: false,
    lastSummaryMessages: null,
    qaHistory: [], // { role, content }
    qaLoading: false,
    transcriptFilter: '',
    showKey: false,
    settingsMessage: '',
    settingsMessageType: 'info',
  };

  async function initStorage() {
    config = mergeConfig(await adapter.getConfig());
    state.mode = config.defaultMode || 'concise';
    state.collapsed = Boolean(config.autoCollapse);
    try {
      const savedCache = await adapter.getValue(CACHE_KEY, {});
      cache = savedCache && typeof savedCache === 'object' ? savedCache : {};
    } catch {
      cache = {};
    }
  }

  async function saveCacheEntry(cacheKey, entry) {
    cache[cacheKey] = { ...entry, savedAt: Date.now() };
    const entries = Object.entries(cache).sort((a, b) => (b[1]?.savedAt || 0) - (a[1]?.savedAt || 0));
    cache = Object.fromEntries(entries.slice(0, MAX_CACHE_ITEMS));
    try {
      await adapter.setValue(CACHE_KEY, cache);
    } catch {
      // Ignore storage quota issues
    }
  }

  function getCacheKey(ctx, mode) {
    return `${ctx?.key || location.pathname}::${mode}`;
  }

  function loadCachedForCurrent(mode) {
    if (!state.ctx) return false;
    const entry = cache[getCacheKey(state.ctx, mode)];
    if (!entry || !entry.summaryText) return false;
    state.summaryText = entry.summaryText;
    if (entry.bundle) {
      state.bundle = entry.bundle;
    }
    state.statusType = 'ok';
    state.statusText = `已加载本地缓存（${getSourceLabel(entry.bundle?.sourceType || entry.sourceType)}）`;
    return true;
  }

  function setStatus(type, text) {
    state.statusType = type;
    state.statusText = text;
    renderStatusOnly();
  }

  function renderStatusOnly() {
    if (!shadow) return;
    const statusEl = shadow.querySelector('#bs-status-bar');
    if (statusEl) {
      if (!state.statusText) {
        statusEl.style.display = 'none';
      } else {
        statusEl.style.display = 'flex';
        statusEl.className = `bs-status ${state.statusType}`;
        statusEl.innerHTML =
          (state.loading && state.statusType === 'info' ? '<span class="bs-spinner"></span>' : '') +
          `<span>${escapeHtml(state.statusText)}</span>`;
      }
    }
    const badgeEl = shadow.querySelector('#bs-source-badge');
    if (badgeEl) {
      const src = state.bundle?.sourceType;
      if (src) {
        badgeEl.style.display = 'inline-block';
        badgeEl.textContent = src === 'official_subtitle'
          ? '官方字幕'
          : src === 'ai_subtitle'
            ? 'AI字幕'
            : src === 'asr_cloud'
              ? '云端ASR'
              : src === 'asr_local'
                ? '本地ASR'
                : '仅弹幕';
        badgeEl.className = `bs-badge ${src === 'danmaku_only' ? 'warn' : 'ok'}`;
      } else {
        badgeEl.style.display = 'none';
      }
    }
  }

  function ensureHostMounted() {
    const ctx = parsePageContext(location.href);
    if (!ctx) {
      if (hostEl && hostEl.isConnected) hostEl.remove();
      return false;
    }

    const existing = document.getElementById(HOST_ID);
    const sidebarTarget = findSidebarAnchor();

    if (sidebarTarget) {
      mountMode = 'sidebar';
      if (!hostEl) {
        hostEl = createHostElement();
      }
      hostEl.classList.remove('floating');
      const { parent, before } = sidebarTarget;
      if (existing !== hostEl || hostEl.parentElement !== parent) {
        if (before && before.parentElement === parent) {
          parent.insertBefore(hostEl, before);
        } else {
          parent.prepend(hostEl);
        }
      }
    } else {
      mountMode = 'floating';
      if (!hostEl) {
        hostEl = createHostElement();
      }
      hostEl.classList.add('floating');
      if (!hostEl.isConnected) {
        document.body.appendChild(hostEl);
      }
    }

    hostEl.classList.toggle('dark', detectDarkMode());
    return true;
  }

  function findSidebarAnchor() {
    const rightInner = document.querySelector('.right-container-inner, .right-container');
    if (rightInner) {
      const danmaku =
        rightInner.querySelector('#danmukuBox') ||
        rightInner.querySelector('.danmaku-box') ||
        rightInner.querySelector('.danmuku-box');
      if (danmaku) return { parent: danmaku.parentElement || rightInner, before: danmaku };
      const upPanel = rightInner.querySelector('.up-panel-container, .up-info-container');
      if (upPanel && upPanel.nextSibling) {
        return { parent: upPanel.parentElement || rightInner, before: upPanel.nextSibling };
      }
      return { parent: rightInner, before: rightInner.firstChild };
    }
    const bangumiRight = document.querySelector('.plp-r, .playlist-container');
    if (bangumiRight) {
      return { parent: bangumiRight, before: bangumiRight.firstChild };
    }
    return null;
  }

  function createHostElement() {
    const el = document.createElement('div');
    el.id = HOST_ID;
    shadow = el.attachShadow({ mode: 'open' });
    const style = document.createElement('style');
    style.textContent = cssText;
    shadow.appendChild(style);
    const root = document.createElement('div');
    root.id = 'bs-root';
    shadow.appendChild(root);

    shadow.addEventListener('click', handleShadowClick);
    shadow.addEventListener('change', handleShadowChange);
    shadow.addEventListener('input', handleShadowInput);
    shadow.addEventListener('submit', handleShadowSubmit);
    return el;
  }

  function render() {
    if (!shadow) return;
    const root = shadow.querySelector('#bs-root');
    if (!root) return;

    const src = state.bundle?.sourceType;
    const badgeLabel = src
      ? src === 'official_subtitle'
        ? '官方字幕'
        : src === 'ai_subtitle'
          ? 'AI字幕'
          : src === 'asr_cloud'
            ? '云端ASR'
            : src === 'asr_local'
              ? '本地ASR'
              : '仅弹幕'
      : '';
    const badgeClass = src === 'danmaku_only' ? 'warn' : 'ok';

    root.innerHTML = `
      <div class="bs-card">
        <div class="bs-header">
          <div class="bs-brand">
            <span class="bs-logo">AI</span>
            <span>B站总结</span>
            <span id="bs-source-badge" class="bs-badge ${badgeClass}" style="display:${badgeLabel ? 'inline-block' : 'none'}">${escapeHtml(badgeLabel)}</span>
          </div>
          <div class="bs-icon-actions">
            <button type="button" class="bs-icon-btn ${state.view === 'chat' ? 'active' : ''}" data-action="toggle-chat" title="打开视频 AI 聊天窗口">💬</button>
            <button type="button" class="bs-icon-btn ${state.view === 'transcript' ? 'active' : ''}" data-action="toggle-transcript" title="查看字幕/转写原文">文</button>
            <button type="button" class="bs-icon-btn ${state.view === 'settings' ? 'active' : ''}" data-action="toggle-settings" title="设置 API Key 与模型">⚙</button>
            <button type="button" class="bs-icon-btn" data-action="toggle-collapse" title="${state.collapsed ? '展开' : '折叠'}">${state.collapsed ? '▾' : '▴'}</button>
          </div>
        </div>
        <div class="bs-body ${state.collapsed ? 'collapsed' : ''}">
          ${state.view === 'settings' ? renderSettingsView() : state.view === 'transcript' ? renderTranscriptView() : state.view === 'chat' ? renderChatView() : renderSummaryView()}
        </div>
      </div>
    `;
  }

  function renderSummaryView() {
    const modeButtons = SUMMARY_MODES.map(
      (m) => `<button type="button" class="bs-tab ${state.mode === m.id ? 'active' : ''}" data-action="set-mode" data-mode="${m.id}" title="${m.label}">${m.short}</button>`
    ).join('');

    const hasSummary = Boolean(state.summaryText);
    const hasKey = Boolean(config?.apiKey || config?.provider === 'ollama' || /^https?:\/\/(127\.0\.0\.1|localhost)/i.test(config?.baseUrl || ''));

    return `
      <div class="bs-controls">
        <div class="bs-tabs">${modeButtons}</div>
        ${state.loading
          ? '<button type="button" class="bs-btn bs-btn-stop" data-action="stop">停止</button>'
          : `<button type="button" class="bs-btn bs-btn-primary" data-action="summarize">${hasSummary ? '重生成' : '一键总结'}</button>`}
      </div>

      <div id="bs-status-bar" class="bs-status ${state.statusType}" style="display:${state.statusText ? 'flex' : 'none'}">
        ${state.loading && state.statusType === 'info' ? '<span class="bs-spinner"></span>' : ''}
        <span>${escapeHtml(state.statusText)}</span>
      </div>

      <div class="bs-content-wrap" id="bs-content-wrap">
        ${hasSummary
          ? `<div class="bs-md" id="bs-md-output">${renderMarkdown(state.summaryText)}</div>`
          : `
            <div class="bs-empty">
              <div class="bs-empty-title">点击「一键总结」提取并生成</div>
              <div class="bs-empty-sub">
                开头先锐评（情绪/价值/关键节点/争议），再生成结构化总结
                ${!hasKey ? '<br><strong style="color:var(--bs-warn)">尚未配置 API Key，请先点击右上角 ⚙ 设置</strong>' : ''}
              </div>
              <div class="bs-row" style="justify-content:center;">
                <button type="button" class="bs-btn bs-btn-primary" data-action="summarize">开始总结当前视频</button>
                ${!hasKey ? '<button type="button" class="bs-btn" data-action="toggle-settings">去配置 Key</button>' : ''}
              </div>
            </div>
          `}
      </div>

      ${hasSummary ? `
        <div class="bs-toolbar">
          ${state.truncated && !state.loading ? '<button type="button" class="bs-btn bs-btn-primary bs-btn-sm" data-action="continue-summary">继续生成</button>' : ''}
          <button type="button" class="bs-btn bs-btn-sm" data-action="copy-summary">复制 Markdown</button>
          <button type="button" class="bs-btn bs-btn-sm" data-action="export-md">导出 .md</button>
          <button type="button" class="bs-btn bs-btn-sm" data-action="toggle-transcript">字幕原文</button>
          ${state.bundle?.segments?.length ? '<button type="button" class="bs-btn bs-btn-sm" data-action="export-srt">导出 .srt</button>' : ''}
        </div>
      ` : ''}

      ${renderChatPanel(false)}
    `;
  }

  function renderChatPanel(isFullView) {
    const hasHistory = state.qaHistory.length > 0;
    const chipsHtml = !hasHistory
      ? `
        <div class="bs-qa-chips">
          ${QUICK_QUESTIONS.map(
            (q) => `<button type="button" class="bs-chip" data-action="quick-ask" data-q="${escapeHtml(q)}" ${state.qaLoading ? 'disabled' : ''}>${escapeHtml(q)}</button>`
          ).join('')}
        </div>
      `
      : '';

    return `
      <div class="bs-qa ${isFullView ? 'full-view' : ''}">
        <div class="bs-qa-header">
          <span class="bs-qa-title">${isFullView ? '💬 视频 AI 聊天窗口' : '💬 继续向 AI 提问'}</span>
          <div class="bs-qa-actions">
            ${hasHistory ? '<button type="button" class="bs-btn bs-btn-sm" data-action="clear-chat">清空</button>' : ''}
            ${isFullView
              ? '<button type="button" class="bs-btn bs-btn-sm" data-action="back-summary">返回总结</button>'
              : '<button type="button" class="bs-btn bs-btn-sm" data-action="toggle-chat">展开聊天</button>'}
          </div>
        </div>
        ${chipsHtml}
        <div class="bs-qa-list ${isFullView ? 'full' : ''}" id="bs-qa-list">
          ${hasHistory
            ? state.qaHistory
                .map(
                  (msg) => `<div class="bs-qa-msg ${msg.role}">${msg.role === 'assistant' ? `<div class="bs-md">${renderMarkdown(msg.content)}</div>` : escapeHtml(msg.content)}</div>`
                )
                .join('')
            : (isFullView ? '<div class="bs-qa-empty">可直接提问，若尚未提取字幕会自动先提取视频内容再作答。</div>' : '')}
        </div>
        <form class="bs-qa-form" id="bs-qa-form">
          <input type="text" class="bs-input" id="bs-qa-input" placeholder="针对该视频向 AI 提问（自动提取字幕/弹幕）..." ${state.qaLoading ? 'disabled' : ''}>
          ${state.qaLoading
            ? '<button type="button" class="bs-btn bs-btn-stop bs-btn-sm" data-action="stop-qa">停止</button>'
            : '<button type="submit" class="bs-btn bs-btn-primary bs-btn-sm">发送</button>'}
        </form>
      </div>
    `;
  }

  function renderChatView() {
    return renderChatPanel(true);
  }

  function renderTranscriptView() {
    const segs = state.bundle?.segments || [];
    const danmaku = state.bundle?.danmaku;
    const kw = state.transcriptFilter.trim().toLowerCase();
    const filtered = kw ? segs.filter((s) => String(s.text).toLowerCase().includes(kw)) : segs;

    return `
      <div class="bs-row" style="justify-content:space-between;margin-bottom:7px;">
        <strong style="font-size:12.5px;">原文与弹幕线索（${segs.length} 条）</strong>
        <button type="button" class="bs-btn bs-btn-sm" data-action="back-summary">返回总结</button>
      </div>
      <div class="bs-row" style="margin-bottom:6px;">
        <input type="text" class="bs-input" id="bs-transcript-search" placeholder="搜索字幕关键词..." value="${escapeHtml(state.transcriptFilter)}">
        ${segs.length ? '<button type="button" class="bs-btn bs-btn-sm" data-action="copy-transcript">复制</button>' : ''}
        ${segs.length ? '<button type="button" class="bs-btn bs-btn-sm" data-action="export-srt">SRT</button>' : ''}
      </div>
      ${!state.bundle ? `
        <div class="bs-empty">
          <div class="bs-empty-sub">尚未提取当前视频字幕</div>
          <button type="button" class="bs-btn bs-btn-primary bs-btn-sm" data-action="extract-only">仅提取字幕/弹幕</button>
        </div>
      ` : ''}
      ${danmaku?.hotspots?.length ? `
        <div style="margin-bottom:6px;">
          <div class="bs-label">弹幕高频时段（共 ${danmaku.total} 条）：</div>
          ${danmaku.hotspots.slice(0, 4).map((h) => `<button type="button" class="bs-ts" data-sec="${h.start}" title="${h.count} 条弹幕">${h.label} (${h.count})</button>`).join(' ')}
        </div>
      ` : ''}
      <div class="bs-transcript-list">
        ${filtered.slice(0, 500).map((s) => `
          <div class="bs-seg">
            <button type="button" class="bs-ts" data-sec="${s.start}">${formatTimestamp(s.start)}</button>
            <span class="bs-seg-text">${escapeHtml(s.text)}</span>
          </div>
        `).join('')}
        ${segs.length > 0 && filtered.length === 0 ? '<div class="bs-hint">无匹配结果</div>' : ''}
      </div>
    `;
  }

  function renderSettingsView() {
    const providerOpts = Object.values(PROVIDER_PRESETS)
      .map((p) => `<option value="${p.id}" ${config.provider === p.id ? 'selected' : ''}>${p.label}</option>`)
      .join('');
    const asrOpts = Object.values(ASR_PRESETS)
      .map((p) => `<option value="${p.id}" ${config.asrPreset === p.id ? 'selected' : ''}>${p.label}</option>`)
      .join('');

    return `
      <div class="bs-row" style="justify-content:space-between;margin-bottom:7px;">
        <strong style="font-size:12.5px;">模型与提取设置</strong>
        <button type="button" class="bs-btn bs-btn-sm" data-action="back-summary">返回</button>
      </div>

      ${state.settingsMessage ? `<div class="bs-status ${state.settingsMessageType}">${escapeHtml(state.settingsMessage)}</div>` : ''}

      <div class="bs-settings">
        <div class="bs-section">
          <div class="bs-section-title">1. 大模型 API 配置</div>
          <div class="bs-field">
            <label class="bs-label">服务商预设</label>
            <select class="bs-select" data-setting="provider">${providerOpts}</select>
          </div>
          <div class="bs-field">
            <label class="bs-label">接口协议</label>
            <select class="bs-select" data-setting="protocol">
              <option value="openai" ${config.protocol === 'openai' ? 'selected' : ''}>OpenAI 兼容（DeepSeek / SiliconFlow / Ollama 等）</option>
              <option value="gemini" ${config.protocol === 'gemini' ? 'selected' : ''}>Google Gemini 原生</option>
              <option value="anthropic" ${config.protocol === 'anthropic' ? 'selected' : ''}>Anthropic Claude 原生</option>
            </select>
          </div>
          <div class="bs-field">
            <label class="bs-label">Base URL</label>
            <input class="bs-input" data-setting="baseUrl" value="${escapeHtml(config.baseUrl)}" placeholder="https://api.deepseek.com/v1">
          </div>
          <div class="bs-field">
            <label class="bs-label">API Key</label>
            <div class="bs-row">
              <input class="bs-input" type="${state.showKey ? 'text' : 'password'}" data-setting="apiKey" value="${escapeHtml(config.apiKey)}" placeholder="${PROVIDER_PRESETS[config.provider]?.keyPlaceholder || 'sk-...'}">
              <button type="button" class="bs-btn bs-btn-sm" data-action="toggle-show-key">${state.showKey ? '隐藏' : '显示'}</button>
            </div>
          </div>
          <div class="bs-field">
            <label class="bs-label">模型名称（Model）</label>
            <input class="bs-input" data-setting="model" value="${escapeHtml(config.model)}" placeholder="deepseek-v4-flash">
          </div>
          <div class="bs-field">
            <label class="bs-label">最大输出 Token（0 = 自动不限制）</label>
            <input class="bs-input" type="number" min="0" step="256" data-setting="maxTokens" value="${Number(config.maxTokens) || 0}" placeholder="0">
            <div class="bs-hint">思考模型（如 Gemini 2.5 / DeepSeek-R1 / Qwen3）建议设为 0，避免推理 token 占满导致正文被截断。</div>
          </div>
          <div class="bs-row">
            <button type="button" class="bs-btn bs-btn-sm" data-action="test-llm">测试连接</button>
            <button type="button" class="bs-btn bs-btn-primary bs-btn-sm" data-action="save-settings">保存设置</button>
          </div>
        </div>

        <div class="bs-section">
          <div class="bs-section-title">2. 字幕 / 弹幕 / 音频 ASR 策略</div>
          <div class="bs-field">
            <label class="bs-label">优先字幕语言</label>
            <select class="bs-select" data-setting="preferSubtitleLang">
              <option value="auto" ${config.preferSubtitleLang === 'auto' ? 'selected' : ''}>自动（人工中文 → AI中文 → 其他）</option>
              <option value="ai-zh" ${config.preferSubtitleLang === 'ai-zh' ? 'selected' : ''}>AI 中文字幕 (ai-zh)</option>
              <option value="zh-CN" ${config.preferSubtitleLang === 'zh-CN' ? 'selected' : ''}>简体中文 (zh-CN)</option>
              <option value="en" ${config.preferSubtitleLang === 'en' ? 'selected' : ''}>英文 (en)</option>
            </select>
          </div>
          <div class="bs-field">
            <label class="bs-checkbox">
              <input type="checkbox" data-setting="includeDanmaku" ${config.includeDanmaku ? 'checked' : ''}>
              <span>附加弹幕热点与高频弹幕（作为互动信号）</span>
            </label>
          </div>
          <div class="bs-field">
            <label class="bs-label">无字幕时音频转写（ASR）</label>
            <select class="bs-select" data-setting="asrMode">
              <option value="off" ${config.asrMode === 'off' ? 'selected' : ''}>关闭（无字幕时仅用弹幕）</option>
              <option value="cloud" ${config.asrMode === 'cloud' ? 'selected' : ''}>云端 ASR（浏览器直取 B站 DASH 音频上传转写）</option>
              <option value="local" ${config.asrMode === 'local' ? 'selected' : ''}>本地 ASR 桥接（复用 bili-watch + faster-whisper）</option>
            </select>
          </div>

          ${config.asrMode === 'cloud' ? `
            <div class="bs-field">
              <label class="bs-label">云端 ASR 预设</label>
              <select class="bs-select" data-setting="asrPreset">${asrOpts}</select>
            </div>
            <div class="bs-field">
              <label class="bs-label">ASR Base URL</label>
              <input class="bs-input" data-setting="asrBaseUrl" value="${escapeHtml(config.asrBaseUrl)}">
            </div>
            <div class="bs-field">
              <label class="bs-label">ASR API Key（留空则复用上方模型 Key）</label>
              <input class="bs-input" type="${state.showKey ? 'text' : 'password'}" data-setting="asrApiKey" value="${escapeHtml(config.asrApiKey)}" placeholder="可选">
            </div>
            <div class="bs-field">
              <label class="bs-label">ASR 模型</label>
              <input class="bs-input" data-setting="asrModel" value="${escapeHtml(config.asrModel)}">
            </div>
            <div class="bs-hint">
              ${isDeepSeekAsrConfig(config)
                ? '默认复用上方 DeepSeek API Key；自动在浏览器内将 B 站音频转为 16kHz WAV 并按 75 秒分段调用 /v1/tools/asr。'
                : `将从 B 站 WBI playurl 接口拉取最低码率音频（上限 ${config.maxAudioMB || 24} MB）。`}
            </div>
          ` : ''}

          ${config.asrMode === 'local' ? `
            <div class="bs-field">
              <label class="bs-label">本地桥接地址</label>
              <input class="bs-input" data-setting="localBridgeUrl" value="${escapeHtml(config.localBridgeUrl)}">
            </div>
            <button type="button" class="bs-btn bs-btn-sm" data-action="check-bridge">检测本地桥接状态</button>
            <div class="bs-hint">启动命令：python3 local-asr-bridge/server.py</div>
          ` : ''}
        </div>

        <div class="bs-section">
          <div class="bs-section-title">3. 自定义提示词与配置备份</div>
          <div class="bs-field">
            <label class="bs-label">自定义 System Prompt（留空则使用模式内置提示词）</label>
            <textarea class="bs-textarea" data-setting="customPrompt" placeholder="可选：例如要求用某领域视角分析...">${escapeHtml(config.customPrompt)}</textarea>
          </div>
          <div class="bs-row">
            <button type="button" class="bs-btn bs-btn-sm" data-action="export-config">导出配置</button>
            <button type="button" class="bs-btn bs-btn-sm" data-action="import-config">导入配置</button>
            <button type="button" class="bs-btn bs-btn-sm" data-action="clear-cache">清空缓存</button>
          </div>
        </div>
      </div>
    `;
  }

  function updateStreamingMarkdown(fullText) {
    const mdEl = shadow?.querySelector('#bs-md-output');
    if (mdEl) {
      mdEl.innerHTML = renderMarkdown(fullText);
      const wrap = shadow.querySelector('#bs-content-wrap');
      if (wrap && wrap.scrollHeight - wrap.scrollTop - wrap.clientHeight < 120) {
        wrap.scrollTop = wrap.scrollHeight;
      }
    } else {
      render();
    }
  }

  async function extractVideoContent() {
    const ctx = parsePageContext(location.href);
    if (!ctx) throw new Error('当前页面不是受支持的 B 站视频页面');
    state.ctx = ctx;

    setStatus('info', '正在获取视频信息...');
    const meta = await fetchVideoMetadata(ctx);

    setStatus('info', '正在提取官方/AI 字幕...');
    const subResult = await fetchSubtitles(meta, adapter, config.preferSubtitleLang);

    let danmaku = null;
    if (config.includeDanmaku || subResult.sourceType === 'none') {
      setStatus('info', '正在解析弹幕热点...');
      danmaku = await fetchDanmaku(meta.cid, adapter, 300);
    }

    let sourceType = subResult.sourceType;
    let segments = subResult.segments || [];

    // Audio ASR fallback when subtitle is unavailable
    if (segments.length === 0 && config.asrMode !== 'off') {
      if (config.asrMode === 'cloud') {
        setStatus('info', '无字幕，正在获取 DASH 音频流...');
        const audioInfo = await fetchDashAudioInfo(meta);
        const estText = audioInfo.estimatedBytes
          ? `（约 ${(audioInfo.estimatedBytes / (1024 * 1024)).toFixed(1)} MB）`
          : '';
        setStatus('info', `正在下载音频${estText}...`);
        const audioBytes = await downloadAudioBytes(
          audioInfo,
          adapter,
          (Number(config.maxAudioMB) || 24) * 1024 * 1024
        );
        setStatus('info', '正在调用云端 ASR 转写音频...');
        const asrResult = await transcribeViaCloudAsr(audioBytes, meta, config, adapter, {
          onProgress: (msg) => setStatus('info', msg),
          signal: activeAbort?.signal || qaAbort?.signal,
        });
        sourceType = asrResult.sourceType;
        segments = asrResult.segments;
      } else if (config.asrMode === 'local') {
        setStatus('info', '无字幕，正在准备音频发送至本地 faster-whisper...');
        let audioBytes = null;
        try {
          const audioInfo = await fetchDashAudioInfo(meta);
          audioBytes = await downloadAudioBytes(
            audioInfo,
            adapter,
            (Number(config.maxAudioMB) || 24) * 1024 * 1024
          );
        } catch {
          // Let local bridge download audio via yt-dlp instead
          audioBytes = null;
        }
        setStatus('info', audioBytes ? '本地 faster-whisper 正在转写音频...' : '通知本地桥接下载并转写音频...');
        const asrResult = await transcribeViaLocalBridge(audioBytes, meta, config, adapter);
        sourceType = asrResult.sourceType;
        segments = asrResult.segments;
      }
    }

    if (segments.length === 0) {
      if (danmaku?.entries?.length) {
        sourceType = 'danmaku_only';
      } else {
        const loginTip = subResult.needLogin ? '（B站提示需登录查看字幕，请先登录网页版 B 站）' : '';
        throw new Error(`未获取到字幕或弹幕${loginTip}。可在设置中开启「云端 ASR」或「本地 ASR 桥接」转写音频。`);
      }
    }

    const bundle = { meta, sourceType, segments, danmaku };
    state.bundle = bundle;
    return bundle;
  }

  async function runSummarize() {
    if (state.loading) return;
    const valid = validateLlmConfig(config);
    if (!valid.ok) {
      state.view = 'settings';
      state.settingsMessage = valid.message;
      state.settingsMessageType = 'warn';
      render();
      return;
    }

    state.view = 'summary';
    state.loading = true;
    state.summaryText = '';
    state.truncated = false;
    state.lastSummaryMessages = null;
    state.qaHistory = [];
    activeAbort = new AbortController();
    render();

    try {
      const ctx = parsePageContext(location.href);
      const canReuseBundle = state.bundle && state.ctx?.key === ctx?.key && state.bundle.sourceType !== 'danmaku_only';
      const bundle = canReuseBundle ? state.bundle : await extractVideoContent();

      if (activeAbort.signal.aborted) return;
      setStatus('info', `已提取${getSourceLabel(bundle.sourceType)}，正在生成总结...`);

      const messages = buildSummaryMessages(bundle, config, state.mode);
      state.lastSummaryMessages = messages;
      let streamMeta = { finishReason: '', truncated: false };
      const fullText = await streamChat(messages, config, adapter, {
        signal: activeAbort.signal,
        onDelta: (_, accumulated) => {
          state.summaryText = accumulated;
          updateStreamingMarkdown(accumulated);
        },
        onMeta: (m) => {
          streamMeta = m;
        },
      });

      state.summaryText = fullText;
      state.truncated = Boolean(streamMeta.truncated);
      state.loading = false;
      activeAbort = null;
      if (state.truncated) {
        setStatus('warn', '内容达到输出上限被截断，可点击「继续生成」补全（或在 ⚙ 设置中将最大输出 Token 设为 0 不限制）');
      } else {
        await saveCacheEntry(getCacheKey(state.ctx, state.mode), {
          summaryText: fullText,
          sourceType: bundle.sourceType,
          bundle,
        });
        setStatus('ok', `总结完成（来源：${getSourceLabel(bundle.sourceType)}）`);
      }
      render();
    } catch (err) {
      state.loading = false;
      activeAbort = null;
      if (err?.name === 'AbortError' || String(err?.message).includes('aborted')) {
        setStatus('warn', '已停止生成');
      } else {
        setStatus('err', err?.message || '总结失败，请检查网络或 API 配置');
      }
      render();
    }
  }

  async function runContinueSummary() {
    if (state.loading || !state.summaryText) return;
    const baseText = state.summaryText;
    const origMessages = state.lastSummaryMessages || (state.bundle ? buildSummaryMessages(state.bundle, config, state.mode) : []);
    const contMessages = buildContinueMessages(origMessages, baseText);

    state.loading = true;
    activeAbort = new AbortController();
    setStatus('info', '正在继续生成剩余内容...');
    render();

    try {
      let streamMeta = { finishReason: '', truncated: false };
      const tail = await streamChat(contMessages, config, adapter, {
        signal: activeAbort.signal,
        onDelta: (_, acc) => {
          state.summaryText = baseText + acc;
          updateStreamingMarkdown(state.summaryText);
        },
        onMeta: (m) => {
          streamMeta = m;
        },
      });

      state.summaryText = baseText + tail;
      state.truncated = Boolean(streamMeta.truncated);
      state.loading = false;
      activeAbort = null;
      if (state.truncated) {
        setStatus('warn', '仍达到输出上限被截断，可继续点击「继续生成」补全');
      } else if (state.bundle) {
        await saveCacheEntry(getCacheKey(state.ctx, state.mode), {
          summaryText: state.summaryText,
          sourceType: state.bundle.sourceType,
          bundle: state.bundle,
        });
        setStatus('ok', `已补全总结（来源：${getSourceLabel(state.bundle.sourceType)}）`);
      }
      render();
    } catch (err) {
      state.loading = false;
      activeAbort = null;
      if (err?.name === 'AbortError' || String(err?.message).includes('aborted')) {
        setStatus('warn', '已停止继续生成');
      } else {
        setStatus('err', err?.message || '继续生成失败');
      }
      render();
    }
  }

  async function runFollowup(question) {
    if (!question || state.qaLoading) return;
    const valid = validateLlmConfig(config);
    if (!valid.ok) {
      state.view = 'settings';
      state.settingsMessage = valid.message;
      state.settingsMessageType = 'warn';
      render();
      return;
    }

    state.qaLoading = true;
    state.qaHistory.push({ role: 'user', content: question });
    const assistantMsg = { role: 'assistant', content: '正在思考...' };
    state.qaHistory.push(assistantMsg);
    qaAbort = new AbortController();
    render();

    try {
      const ctx = parsePageContext(location.href);
      const canReuse = state.bundle && state.ctx?.key === ctx?.key;
      if (!canReuse) {
        assistantMsg.content = '正在提取视频字幕/内容...';
        const qaList = shadow?.querySelector('#bs-qa-list');
        if (qaList && qaList.lastElementChild) {
          qaList.lastElementChild.innerHTML = `<div class="bs-md">${renderMarkdown(assistantMsg.content)}</div>`;
          qaList.scrollTop = qaList.scrollHeight;
        }
        await extractVideoContent();
      }
      if (qaAbort.signal.aborted) {
        assistantMsg.content = '已停止回答';
        return;
      }

      const messages = buildFollowupMessages(
        state.bundle,
        state.summaryText,
        state.qaHistory.slice(0, -2),
        question
      );
      const fullText = await streamChat(messages, config, adapter, {
        signal: qaAbort.signal,
        onDelta: (_, acc) => {
          assistantMsg.content = acc;
          const qaList = shadow?.querySelector('#bs-qa-list');
          if (qaList && qaList.lastElementChild) {
            qaList.lastElementChild.innerHTML = `<div class="bs-md">${renderMarkdown(acc)}</div>`;
            qaList.scrollTop = qaList.scrollHeight;
          }
        },
      });
      assistantMsg.content = fullText;
    } catch (err) {
      if (err?.name === 'AbortError' || String(err?.message).includes('aborted')) {
        assistantMsg.content = '已停止回答';
      } else {
        assistantMsg.content = `请求失败：${err?.message || '未知错误'}`;
      }
    } finally {
      state.qaLoading = false;
      qaAbort = null;
      render();
    }
  }

  async function handleShadowClick(e) {
    const tsBtn = e.target.closest('[data-sec]');
    if (tsBtn) {
      seekBilibiliVideo(tsBtn.getAttribute('data-sec'));
      return;
    }

    const btn = e.target.closest('[data-action]');
    if (!btn) return;
    const action = btn.getAttribute('data-action');

    if (action === 'toggle-collapse') {
      state.collapsed = !state.collapsed;
      render();
    } else if (action === 'toggle-settings') {
      state.view = state.view === 'settings' ? 'summary' : 'settings';
      state.settingsMessage = '';
      render();
    } else if (action === 'toggle-chat') {
      state.view = state.view === 'chat' ? 'summary' : 'chat';
      render();
    } else if (action === 'clear-chat') {
      if (qaAbort) qaAbort.abort();
      state.qaHistory = [];
      state.qaLoading = false;
      render();
    } else if (action === 'stop-qa') {
      if (qaAbort) qaAbort.abort();
    } else if (action === 'quick-ask') {
      const q = btn.getAttribute('data-q');
      if (q) runFollowup(q);
    } else if (action === 'toggle-transcript') {
      state.view = state.view === 'transcript' ? 'summary' : 'transcript';
      render();
    } else if (action === 'back-summary') {
      state.view = 'summary';
      render();
    } else if (action === 'set-mode') {
      const mode = btn.getAttribute('data-mode');
      if (mode && mode !== state.mode) {
        state.mode = mode;
        if (!loadCachedForCurrent(mode)) {
          state.summaryText = '';
          state.statusText = '';
        }
        render();
      }
    } else if (action === 'summarize') {
      runSummarize();
    } else if (action === 'continue-summary') {
      runContinueSummary();
    } else if (action === 'stop') {
      if (activeAbort) activeAbort.abort();
      if (qaAbort) qaAbort.abort();
    } else if (action === 'extract-only') {
      state.loading = true;
      render();
      try {
        await extractVideoContent();
        setStatus('ok', '提取完成');
      } catch (err) {
        setStatus('err', err?.message || '提取失败');
      } finally {
        state.loading = false;
        render();
      }
    } else if (action === 'copy-summary') {
      try {
        await navigator.clipboard.writeText(state.summaryText);
        setStatus('ok', '已复制 Markdown 总结');
      } catch {
        setStatus('warn', '复制失败，请手动选中复制');
      }
    } else if (action === 'copy-transcript') {
      const text = (state.bundle?.segments || [])
        .map((s) => `[${formatTimestamp(s.start)}] ${s.text}`)
        .join('\n');
      try {
        await navigator.clipboard.writeText(text);
        setStatus('ok', '已复制字幕原文');
      } catch {
        setStatus('warn', '复制失败');
      }
    } else if (action === 'export-md') {
      const title = state.bundle?.meta?.title || state.ctx?.bvid || 'bilibili-summary';
      const header = `# ${title}\n\n- 链接：${state.bundle?.meta?.canonicalUrl || location.href}\n- UP主：${state.bundle?.meta?.uploader || '未知'}\n- 来源：${getSourceLabel(state.bundle?.sourceType)}\n\n`;
      downloadTextFile(`${sanitizeFilename(title)}.md`, header + state.summaryText);
    } else if (action === 'export-srt') {
      const title = state.bundle?.meta?.title || state.ctx?.bvid || 'subtitle';
      const srt = exportSrt(state.bundle?.segments || []);
      if (srt) downloadTextFile(`${sanitizeFilename(title)}.srt`, srt, 'text/plain;charset=utf-8');
    } else if (action === 'toggle-show-key') {
      state.showKey = !state.showKey;
      render();
    } else if (action === 'save-settings') {
      await adapter.setConfig(config);
      state.settingsMessage = '设置已保存';
      state.settingsMessageType = 'ok';
      render();
    } else if (action === 'test-llm') {
      const valid = validateLlmConfig(config);
      if (!valid.ok) {
        state.settingsMessage = valid.message;
        state.settingsMessageType = 'warn';
        render();
        return;
      }
      state.settingsMessage = '正在测试连接...';
      state.settingsMessageType = 'info';
      render();
      try {
        await adapter.setConfig(config);
        const res = await testConnection(config, adapter);
        state.settingsMessage = `连接成功！延迟 ${res.latencyMs}ms（回复：${res.reply}）`;
        state.settingsMessageType = 'ok';
      } catch (err) {
        state.settingsMessage = `连接失败：${err?.message || '未知错误'}`;
        state.settingsMessageType = 'err';
      }
      render();
    } else if (action === 'check-bridge') {
      state.settingsMessage = '正在检测本地桥接...';
      state.settingsMessageType = 'info';
      render();
      try {
        const health = await checkLocalBridgeHealth(config.localBridgeUrl, adapter);
        const details = [
          health.ok ? '在线' : '异常',
          `yt-dlp: ${health.yt_dlp ? '✓' : '✗'}`,
          `faster-whisper: ${health.faster_whisper ? '✓' : '✗'}`,
          `uv: ${health.uv ? '✓' : '✗'}`,
        ].join(' | ');
        state.settingsMessage = `桥接状态：${details}`;
        state.settingsMessageType = health.ok ? 'ok' : 'warn';
      } catch (err) {
        state.settingsMessage = `无法连接本地桥接（${config.localBridgeUrl}）：请先运行 python3 local-asr-bridge/server.py`;
        state.settingsMessageType = 'err';
      }
      render();
    } else if (action === 'export-config') {
      downloadTextFile('bili-ai-summary-config.json', JSON.stringify(config, null, 2), 'application/json');
    } else if (action === 'import-config') {
      const input = document.createElement('input');
      input.type = 'file';
      input.accept = '.json,application/json';
      input.onchange = async () => {
        const file = input.files?.[0];
        if (!file) return;
        try {
          const parsed = JSON.parse(await file.text());
          config = mergeConfig(parsed);
          await adapter.setConfig(config);
          state.settingsMessage = '配置已导入并保存';
          state.settingsMessageType = 'ok';
        } catch {
          state.settingsMessage = '导入失败：JSON 格式无效';
          state.settingsMessageType = 'err';
        }
        render();
      };
      input.click();
    } else if (action === 'clear-cache') {
      cache = {};
      await adapter.setValue(CACHE_KEY, {});
      state.settingsMessage = '已清空本地总结缓存';
      state.settingsMessageType = 'ok';
      render();
    }
  }

  function handleShadowChange(e) {
    const el = e.target;
    const key = el.getAttribute('data-setting');
    if (!key) return;

    if (el.type === 'checkbox') {
      config[key] = el.checked;
      return;
    }

    if (key === 'maxTokens') {
      config.maxTokens = Math.max(0, Number(el.value) || 0);
      config.maxTokensUserSet = true;
      return;
    }

    if (key === 'asrMode' || key === 'asrPreset' || key === 'asrBaseUrl' || key === 'asrApiKey' || key === 'asrModel') {
      config.asrConfigUserSet = true;
    }

    config[key] = el.value;
    if (key === 'provider') {
      const preset = PROVIDER_PRESETS[el.value];
      if (preset && preset.id !== 'custom') {
        config.protocol = preset.protocol;
        config.baseUrl = preset.baseUrl;
        config.model = preset.model;
      }
      render();
    } else if (key === 'asrPreset') {
      const preset = ASR_PRESETS[el.value];
      if (preset && preset.id !== 'custom') {
        config.asrProtocol = preset.protocol || 'openai';
        config.asrBaseUrl = preset.baseUrl;
        config.asrModel = preset.model;
      } else {
        config.asrProtocol = 'openai';
      }
      render();
    } else if (key === 'asrMode' || key === 'protocol') {
      render();
    }
  }

  function handleShadowInput(e) {
    const el = e.target;
    if (el.id === 'bs-transcript-search') {
      state.transcriptFilter = el.value;
      const listEl = shadow.querySelector('.bs-transcript-list');
      if (listEl) {
        const segs = state.bundle?.segments || [];
        const kw = state.transcriptFilter.trim().toLowerCase();
        const filtered = kw ? segs.filter((s) => String(s.text).toLowerCase().includes(kw)) : segs;
        listEl.innerHTML = filtered
          .slice(0, 500)
          .map(
            (s) => `<div class="bs-seg"><button type="button" class="bs-ts" data-sec="${s.start}">${formatTimestamp(s.start)}</button><span class="bs-seg-text">${escapeHtml(s.text)}</span></div>`
          )
          .join('');
      }
      return;
    }
    const key = el.getAttribute('data-setting');
    if (key && el.type !== 'checkbox') {
      if (key === 'maxTokens') {
        config.maxTokens = Math.max(0, Number(el.value) || 0);
        config.maxTokensUserSet = true;
      } else {
        if (key === 'asrBaseUrl' || key === 'asrApiKey' || key === 'asrModel') {
          config.asrConfigUserSet = true;
        }
        config[key] = el.value;
      }
    }
  }

  function handleShadowSubmit(e) {
    if (e.target.id === 'bs-qa-form') {
      e.preventDefault();
      const input = shadow.querySelector('#bs-qa-input');
      const q = input?.value?.trim();
      if (q) {
        input.value = '';
        runFollowup(q);
      }
    }
  }

  /**
   * Wait until Bilibili's Vue 2 SSR hydration finishes before inserting any node
   * into .right-container-inner. Inserting early shifts sibling indices during
   * hydrate() and crashes Vue ($scopedSlots / toLowerCase), leaving recommendations
   * and comments stuck as skeleton placeholders.
   */
  function waitForBilibiliHydration() {
    if (hydrationReady) return Promise.resolve();
    if (hydrationPromise) return hydrationPromise;

    hydrationPromise = (async () => {
      if (document.readyState !== 'complete') {
        await new Promise((resolve) => {
          const onLoad = () => resolve();
          window.addEventListener('load', onLoad, { once: true });
          // Safety cap in case load is stalled by a slow third-party ad/image
          setTimeout(onLoad, 6000);
        });
      }

      const start = Date.now();
      const maxWaitMs = 5000;
      while (Date.now() - start < maxWaitMs) {
        const ssrPending = Boolean(document.querySelector('[data-server-rendered]'));
        const hasRightContainer = Boolean(document.querySelector('.right-container-inner, .right-container'));
        const hydratedSignal =
          !hasRightContainer ||
          Boolean(
            document.querySelector(
              '.bpx-player-ctrl-btn, #danmukuBox .bui-collapse-header, .bpx-player-video-wrap video'
            )
          );
        if (!ssrPending && hydratedSignal) {
          break;
        }
        await new Promise((resolve) => setTimeout(resolve, 150));
      }

      // Extra settle delay for lazy sub-components inside .right-container-inner
      await new Promise((resolve) => setTimeout(resolve, 600));
      hydrationReady = true;
    })();

    return hydrationPromise;
  }

  function onUrlMaybeChanged() {
    if (!hydrationReady) return;
    const current = location.href;
    if (current === lastUrl) return;
    lastUrl = current;
    const nextCtx = parsePageContext(current);
    const prevKey = state.ctx?.key;
    state.ctx = nextCtx;

    if (!nextCtx) {
      if (hostEl && hostEl.isConnected) hostEl.remove();
      return;
    }

    if (nextCtx.key !== prevKey) {
      if (activeAbort) activeAbort.abort();
      if (qaAbort) qaAbort.abort();
      state.loading = false;
      state.qaLoading = false;
      state.bundle = null;
      state.summaryText = '';
      state.truncated = false;
      state.lastSummaryMessages = null;
      state.qaHistory = [];
      state.statusText = '';
      state.transcriptFilter = '';
      loadCachedForCurrent(state.mode);
    }

    if (ensureHostMounted()) {
      render();
    }
  }

  function installSpaWatchers() {
    const origPush = history.pushState;
    const origReplace = history.replaceState;
    history.pushState = function (...args) {
      const ret = origPush.apply(this, args);
      setTimeout(onUrlMaybeChanged, 120);
      return ret;
    };
    history.replaceState = function (...args) {
      const ret = origReplace.apply(this, args);
      setTimeout(onUrlMaybeChanged, 120);
      return ret;
    };
    window.addEventListener('popstate', () => setTimeout(onUrlMaybeChanged, 120));
    setInterval(onUrlMaybeChanged, 900);

    let remountTimer = null;
    const observer = new MutationObserver(() => {
      if (!hydrationReady || remountTimer) return;
      remountTimer = setTimeout(() => {
        remountTimer = null;
        if (!hydrationReady || !parsePageContext(location.href)) return;
        const needRemount = !hostEl || !hostEl.isConnected;
        const hasSidebar = Boolean(findSidebarAnchor());
        if (needRemount || (hasSidebar && mountMode === 'floating')) {
          ensureHostMounted();
          render();
        }
      }, 450);
    });
    observer.observe(document.documentElement, { childList: true, subtree: true });
  }

  return {
    async start() {
      await initStorage();
      state.ctx = parsePageContext(location.href);
      if (state.ctx) {
        loadCachedForCurrent(state.mode);
      }

      if (typeof adapter.onConfigChanged === 'function') {
        adapter.onConfigChanged((newCfg) => {
          config = mergeConfig(newCfg);
          if (state.view === 'settings') render();
        });
      }

      if (typeof adapter.registerMenus === 'function') {
        adapter.registerMenus({
          openSettings: async () => {
            await waitForBilibiliHydration();
            state.collapsed = false;
            state.view = 'settings';
            ensureHostMounted();
            render();
          },
          triggerSummary: async () => {
            await waitForBilibiliHydration();
            state.collapsed = false;
            ensureHostMounted();
            runSummarize();
          },
        });
      }

      await waitForBilibiliHydration();
      if (parsePageContext(location.href) && ensureHostMounted()) {
        render();
      }
      installSpaWatchers();
    },
  };
}
