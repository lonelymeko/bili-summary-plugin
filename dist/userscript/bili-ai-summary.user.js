// ==UserScript==
// @name         B站视频 AI 一键总结
// @namespace    https://github.com/lonelymeko/bili-summary-plugin
// @version      1.0.7
// @description  一键总结 B 站视频（官方/AI字幕 → 弹幕热点 → DeepSeek 并发云端/本地 ASR 音频转写），开头锐评 + 视频 AI 聊天窗口 + 自定义模型 API Key。
// @author       lonelymeko
// @license      MIT
// @homepageURL  https://github.com/lonelymeko/bili-summary-plugin
// @supportURL   https://github.com/lonelymeko/bili-summary-plugin/issues
// @updateURL    https://raw.githubusercontent.com/lonelymeko/bili-summary-plugin/main/dist/userscript/bili-ai-summary.user.js
// @downloadURL  https://raw.githubusercontent.com/lonelymeko/bili-summary-plugin/main/dist/userscript/bili-ai-summary.user.js
// @match        https://www.bilibili.com/video/*
// @match        https://www.bilibili.com/bangumi/play/*
// @match        https://www.bilibili.com/list/*
// @match        https://www.bilibili.com/festival/*
// @icon         https://www.bilibili.com/favicon.ico
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_xmlhttpRequest
// @grant        GM_registerMenuCommand
// @connect      *
// @connect      127.0.0.1
// @connect      localhost
// @connect      aisubtitle.hdslb.com
// @connect      i0.hdslb.com
// @connect      comment.bilibili.com
// @connect      api.bilibili.com
// @connect      api.deepseek.com
// @connect      api.openai.com
// @connect      api.siliconflow.cn
// @connect      generativelanguage.googleapis.com
// @connect      api.anthropic.com
// @connect      openrouter.ai
// @connect      api.groq.com
// @run-at       document-idle
// ==/UserScript==

(function () {
'use strict';

/* === src/core/md5.js === */
/**
 * Pure JavaScript RFC 1321 MD5 implementation.
 * Returns a 32-character lowercase hexadecimal digest.
 * Used for Bilibili WBI request signing.
 */

const K = new Uint32Array([
  0xd76aa478, 0xe8c7b756, 0x242070db, 0xc1bdceee, 0xf57c0faf, 0x4787c62a, 0xa8304613, 0xfd469501,
  0x698098d8, 0x8b44f7af, 0xffff5bb1, 0x895cd7be, 0x6b901122, 0xfd987193, 0xa679438e, 0x49b40821,
  0xf61e2562, 0xc040b340, 0x265e5a51, 0xe9b6c7aa, 0xd62f105d, 0x02441453, 0xd8a1e681, 0xe7d3fbc8,
  0x21e1cde6, 0xc33707d6, 0xf4d50d87, 0x455a14ed, 0xa9e3e905, 0xfcefa3f8, 0x676f02d9, 0x8d2a4c8a,
  0xfffa3942, 0x8771f681, 0x6d9d6122, 0xfde5380c, 0xa4beea44, 0x4bdecfa9, 0xf6bb4b60, 0xbebfbc70,
  0x289b7ec6, 0xeaa127fa, 0xd4ef3085, 0x04881d05, 0xd9d4d039, 0xe6db99e5, 0x1fa27cf8, 0xc4ac5665,
  0xf4292244, 0x432aff97, 0xab9423a7, 0xfc93a039, 0x655b59c3, 0x8f0ccc92, 0xffeff47d, 0x85845dd1,
  0x6fa87e4f, 0xfe2ce6e0, 0xa3014314, 0x4e0811a1, 0xf7537e82, 0xbd3af235, 0x2ad7d2bb, 0xeb86d391,
]);

const S = [
  7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22,
  5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20,
  4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23,
  6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21,
];

function rotl(x, n) {
  return (x << n) | (x >>> (32 - n));
}

function toHexLE(word) {
  let out = '';
  for (let i = 0; i < 4; i++) {
    out += ((word >>> (i * 8)) & 0xff).toString(16).padStart(2, '0');
  }
  return out;
}

function md5(input) {
  const bytes = new TextEncoder().encode(String(input));
  const origLen = bytes.length;
  const padLen = ((56 - ((origLen + 1) % 64)) + 64) % 64;
  const totalLen = origLen + 1 + padLen + 8;
  const buf = new Uint8Array(totalLen);
  buf.set(bytes, 0);
  buf[origLen] = 0x80;

  const view = new DataView(buf.buffer);
  const bitLen = origLen * 8;
  view.setUint32(totalLen - 8, bitLen >>> 0, true);
  view.setUint32(totalLen - 4, Math.floor(bitLen / 0x100000000) >>> 0, true);

  let a0 = 0x67452301;
  let b0 = 0xefcdab89;
  let c0 = 0x98badcfe;
  let d0 = 0x10325476;

  const M = new Uint32Array(16);
  for (let offset = 0; offset < totalLen; offset += 64) {
    for (let j = 0; j < 16; j++) {
      M[j] = view.getUint32(offset + j * 4, true);
    }

    let A = a0;
    let B = b0;
    let C = c0;
    let D = d0;

    for (let i = 0; i < 64; i++) {
      let F;
      let g;
      if (i < 16) {
        F = (B & C) | (~B & D);
        g = i;
      } else if (i < 32) {
        F = (D & B) | (~D & C);
        g = (5 * i + 1) % 16;
      } else if (i < 48) {
        F = B ^ C ^ D;
        g = (3 * i + 5) % 16;
      } else {
        F = C ^ (B | ~D);
        g = (7 * i) % 16;
      }
      const temp = D;
      D = C;
      C = B;
      const sum = (A + F + K[i] + M[g]) >>> 0;
      B = (B + rotl(sum, S[i])) >>> 0;
      A = temp;
    }

    a0 = (a0 + A) >>> 0;
    b0 = (b0 + B) >>> 0;
    c0 = (c0 + C) >>> 0;
    d0 = (d0 + D) >>> 0;
  }

  return toHexLE(a0) + toHexLE(b0) + toHexLE(c0) + toHexLE(d0);
}


/* === src/core/config.js === */
/**
 * Configuration schema, provider presets, ASR presets, and prompt templates.
 */

const STORAGE_KEY = 'bili_ai_summary_config_v1';
const CACHE_KEY = 'bili_ai_summary_cache_v3';
const MAX_CACHE_ITEMS = 20;

const PROVIDER_PRESETS = {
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

const ASR_PRESETS = {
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

const SUMMARY_MODES = [
  { id: 'concise', label: '精炼总结', short: '精炼' },
  { id: 'bililens', label: 'BiliLens 深度', short: '深度' },
  { id: 'study', label: '学习笔记', short: '笔记' },
];

const DEFAULT_CONFIG = {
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

function mergeConfig(saved) {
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

function normalizeBaseUrl(url) {
  return String(url || '').trim().replace(/\/+$/, '');
}

function validateLlmConfig(config) {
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


/* === src/core/bilibili.js === */
/**
 * Bilibili metadata, WBI signing, subtitle, danmaku, and DASH audio extractor.
 * Ported & adapted from local skills:
 *   - ~/.agents/skills/bili-watch/scripts/bili_watch.py
 *   - ~/.codex/skills/bilibili-video-parser/scripts/bilibili_extract.py
 */

const API_ROOT = 'https://api.bilibili.com';

const MIXIN_KEY_ENC_TAB = [
  46, 47, 18, 2, 53, 8, 23, 32, 15, 50, 10, 31, 58, 3, 45, 35,
  27, 43, 5, 49, 33, 9, 42, 19, 29, 28, 14, 39, 12, 38, 41, 13,
  37, 48, 7, 16, 24, 55, 40, 61, 26, 17, 11, 52, 34, 44, 25, 57,
  60, 59, 22, 6, 63, 1, 4, 30, 51, 62, 21, 0, 54, 36, 20, 56,
];

let wbiCache = {
  imgKey: '',
  subKey: '',
  fetchedAt: 0,
};

function getMixinKey(orig) {
  let result = '';
  for (const idx of MIXIN_KEY_ENC_TAB) {
    if (idx < orig.length) {
      result += orig[idx];
    }
  }
  return result.slice(0, 32);
}

/**
 * Sign query params with Bilibili WBI algorithm.
 * Strips [!'()*] per Bilibili spec, sorts keys lexicographically,
 * appends wts (unix seconds), and computes w_rid = md5(query + mixinKey).
 */
function signWbiParams(params, imgKey, subKey, nowSec = null) {
  const mixinKey = getMixinKey(String(imgKey) + String(subKey));
  const wts = nowSec === null ? Math.floor(Date.now() / 1000) : Math.floor(nowSec);
  const cleaned = { ...params, wts };
  const chrFilter = /[!'()*]/g;

  const query = Object.keys(cleaned)
    .sort()
    .filter((k) => cleaned[k] !== undefined && cleaned[k] !== null)
    .map((k) => {
      const value = String(cleaned[k]).replace(chrFilter, '');
      return `${encodeURIComponent(k)}=${encodeURIComponent(value)}`;
    })
    .join('&');

  const wRid = md5(query + mixinKey);
  return `${query}&w_rid=${wRid}`;
}

function formatTimestamp(seconds) {
  const s = Math.max(0, Math.floor(Number(seconds) || 0));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  if (h > 0) {
    return `${h}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}`;
  }
  return `${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}`;
}

function formatSrtTime(seconds) {
  const millis = Math.max(0, Math.round((Number(seconds) || 0) * 1000));
  const h = Math.floor(millis / 3600000);
  const m = Math.floor((millis % 3600000) / 60000);
  const s = Math.floor((millis % 60000) / 1000);
  const ms = millis % 1000;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')},${String(ms).padStart(3, '0')}`;
}

function exportSrt(segments) {
  if (!Array.isArray(segments) || segments.length === 0) return '';
  return (
    segments
      .map((seg, i) => {
        const start = formatSrtTime(seg.start ?? 0);
        const end = formatSrtTime(seg.end ?? seg.start ?? 0);
        return `${i + 1}\n${start} --> ${end}\n${String(seg.text || '').trim()}`;
      })
      .join('\n\n') + '\n'
  );
}

/**
 * Parse current Bilibili URL into a normalized video identifier & page number.
 * Supports: /video/BV..., /video/av..., /bangumi/play/ep..., /bangumi/play/ss...,
 *           /list/...?bvid=BV..., and /festival/...?bvid=BV...
 */
function parsePageContext(urlString) {
  if (!urlString) return null;
  let u;
  try {
    u = new URL(urlString);
  } catch {
    return null;
  }
  const path = u.pathname;
  const pageParam = u.searchParams.get('p');
  const page = pageParam && /^\d+$/.test(pageParam) ? Math.max(1, parseInt(pageParam, 10)) : 1;

  const qBvid = u.searchParams.get('bvid');
  if (qBvid && /^BV[0-9A-Za-z]+$/i.test(qBvid)) {
    return { kind: 'bvid', bvid: qBvid, page, key: `${qBvid}_p${page}` };
  }

  const bvMatch = path.match(/\/video\/(BV[0-9A-Za-z]+)/i);
  if (bvMatch) {
    const bvid = bvMatch[1];
    return { kind: 'bvid', bvid, page, key: `${bvid}_p${page}` };
  }

  const avMatch = path.match(/\/video\/av(\d+)/i);
  if (avMatch) {
    const aid = Number(avMatch[1]);
    return { kind: 'aid', aid, page, key: `av${aid}_p${page}` };
  }

  const epMatch = path.match(/\/bangumi\/play\/ep(\d+)/i);
  if (epMatch) {
    const epId = Number(epMatch[1]);
    return { kind: 'ep', epId, page: 1, key: `ep${epId}` };
  }

  const ssMatch = path.match(/\/bangumi\/play\/ss(\d+)/i);
  if (ssMatch) {
    const seasonId = Number(ssMatch[1]);
    return { kind: 'ss', seasonId, page: 1, key: `ss${seasonId}` };
  }

  return null;
}

async function fetchBiliJson(url) {
  const resp = await fetch(url, {
    credentials: 'include',
    headers: { Accept: 'application/json, text/plain, */*' },
  });
  if (!resp.ok) {
    throw new Error(`B站接口 HTTP ${resp.status}`);
  }
  return resp.json();
}

async function getWbiKeys(forceRefresh = false) {
  const now = Date.now();
  if (!forceRefresh && wbiCache.imgKey && wbiCache.subKey && now - wbiCache.fetchedAt < 30 * 60 * 1000) {
    return { imgKey: wbiCache.imgKey, subKey: wbiCache.subKey };
  }
  const nav = await fetchBiliJson(`${API_ROOT}/x/web-interface/nav`);
  const wbi = nav?.data?.wbi_img || {};
  const imgKey = String(wbi.img_url || '').split('/').pop().split('.')[0] || '';
  const subKey = String(wbi.sub_url || '').split('/').pop().split('.')[0] || '';
  const isLogin = Boolean(nav?.data?.isLogin);
  if (imgKey && subKey) {
    wbiCache = { imgKey, subKey, fetchedAt: now };
  }
  return { imgKey, subKey, isLogin };
}

async function fetchVideoMetadata(ctx) {
  let bvid = ctx.bvid || '';
  let aid = ctx.aid || null;
  let episodeTitle = '';

  if (ctx.kind === 'ep' || ctx.kind === 'ss') {
    const q = ctx.kind === 'ep' ? `ep_id=${ctx.epId}` : `season_id=${ctx.seasonId}`;
    const seasonJson = await fetchBiliJson(`${API_ROOT}/pgc/view/web/season?${q}`);
    const episodes = seasonJson?.result?.episodes || [];
    const ep = ctx.kind === 'ep'
      ? episodes.find((item) => item.id === ctx.epId)
      : episodes[0];
    if (!ep || !ep.bvid) {
      throw new Error('未能从番剧/课程页面解析出对应视频 BV 号');
    }
    bvid = ep.bvid;
    aid = ep.aid || null;
    episodeTitle = ep.share_copy || ep.long_title || ep.title || '';
  }

  const query = bvid ? `bvid=${encodeURIComponent(bvid)}` : `aid=${encodeURIComponent(aid)}`;
  const viewJson = await fetchBiliJson(`${API_ROOT}/x/web-interface/view?${query}`);
  if (viewJson.code !== 0 || !viewJson.data) {
    throw new Error(viewJson.message || `获取视频信息失败 (${viewJson.code})`);
  }
  const d = viewJson.data;
  const pages = Array.isArray(d.pages) && d.pages.length > 0
    ? d.pages
    : [{ cid: d.cid, page: 1, part: d.title, duration: d.duration }];
  const pageIdx = Math.min(Math.max(0, (ctx.page || 1) - 1), pages.length - 1);
  const selectedPage = pages[pageIdx];

  let tags = [];
  try {
    const tagJson = await fetchBiliJson(`${API_ROOT}/x/tag/archive/tags?bvid=${encodeURIComponent(d.bvid)}`);
    if (tagJson?.code === 0 && Array.isArray(tagJson.data)) {
      tags = tagJson.data.map((t) => t.tag_name).filter(Boolean).slice(0, 12);
    }
  } catch {
    // Tags are optional
  }

  return {
    bvid: d.bvid,
    aid: d.aid,
    cid: selectedPage.cid || d.cid,
    page: pageIdx + 1,
    totalPages: pages.length,
    pages: pages.map((p) => ({ page: p.page, cid: p.cid, title: p.part, duration: p.duration })),
    title: episodeTitle || d.title || '',
    partTitle: pages.length > 1 ? (selectedPage.part || '') : '',
    desc: (d.desc || '').trim(),
    uploader: d.owner?.name || '',
    uploaderMid: d.owner?.mid || '',
    duration: Number(selectedPage.duration || d.duration || 0),
    tname: d.tname || '',
    pubdate: d.pubdate ? new Date(d.pubdate * 1000).toISOString().slice(0, 10) : '',
    stat: {
      view: d.stat?.view ?? null,
      danmaku: d.stat?.danmaku ?? null,
      reply: d.stat?.reply ?? null,
      like: d.stat?.like ?? null,
      coin: d.stat?.coin ?? null,
      favorite: d.stat?.favorite ?? null,
      share: d.stat?.share ?? null,
    },
    tags,
    canonicalUrl: pages.length > 1
      ? `https://www.bilibili.com/video/${d.bvid}/?p=${pageIdx + 1}`
      : `https://www.bilibili.com/video/${d.bvid}/`,
    fetchedAt: new Date().toISOString(),
  };
}

/**
 * Choose best subtitle track.
 * Priority: exact preferred lang -> official/human Chinese -> AI Chinese -> other human -> other AI.
 */
function chooseSubtitleTrack(subtitles, preferredLang = 'auto') {
  if (!Array.isArray(subtitles) || subtitles.length === 0) return null;

  const pref = String(preferredLang || 'auto').toLowerCase();
  if (pref && pref !== 'auto') {
    const exact = subtitles.find((s) => {
      const lan = String(s.lan || '').toLowerCase();
      const doc = String(s.lan_doc || '').toLowerCase();
      return lan === pref || doc === pref || lan.startsWith(pref);
    });
    if (exact) return exact;
  }

  const rank = (item) => {
    const lan = String(item.lan || '').toLowerCase();
    const isAi = Boolean(item.ai_type) || lan.startsWith('ai-');
    const isZh = lan === 'zh-cn' || lan === 'zh-hans' || lan === 'zh' || lan === 'ai-zh' || lan.startsWith('zh');
    if (!isAi && isZh) return 0; // official/human Chinese
    if (isAi && isZh) return 1;  // AI Chinese
    if (!isAi) return 2;         // other official/human
    return 3;                    // other AI
  };

  return [...subtitles].sort((a, b) => rank(a) - rank(b))[0];
}

function normalizeSubtitleUrl(rawUrl) {
  if (!rawUrl) return '';
  if (rawUrl.startsWith('//')) return `https:${rawUrl}`;
  if (rawUrl.startsWith('http://')) return rawUrl.replace(/^http:\/\//i, 'https://');
  return rawUrl;
}

function normalizeSubtitleBody(payload) {
  const body = payload?.body;
  if (!Array.isArray(body)) return [];
  const segments = [];
  for (const item of body) {
    const text = String(item?.content || '').trim();
    if (!text) continue;
    const start = Number(item.from ?? 0);
    const end = Number(item.to ?? start);
    segments.push({
      start: Math.round(start * 1000) / 1000,
      end: Math.round(end * 1000) / 1000,
      text,
    });
  }
  return segments;
}

async function fetchSubtitles(meta, adapter, preferredLang = 'auto') {
  const { imgKey, subKey } = await getWbiKeys();
  let playerUrl;
  if (imgKey && subKey) {
    const signed = signWbiParams({ aid: meta.aid, cid: meta.cid, bvid: meta.bvid }, imgKey, subKey);
    playerUrl = `${API_ROOT}/x/player/wbi/v2?${signed}`;
  } else {
    playerUrl = `${API_ROOT}/x/player/wbi/v2?aid=${meta.aid}&cid=${meta.cid}&bvid=${encodeURIComponent(meta.bvid)}`;
  }

  let playerData;
  try {
    playerData = await fetchBiliJson(playerUrl);
  } catch {
    // Fallback to non-WBI player/v2 endpoint
    playerData = await fetchBiliJson(`${API_ROOT}/x/player/v2?aid=${meta.aid}&cid=${meta.cid}&bvid=${encodeURIComponent(meta.bvid)}`);
  }

  const data = playerData?.data || {};
  const needLogin = Boolean(data.need_login_subtitle);
  const subtitles = data?.subtitle?.subtitles || [];
  const selectedTrack = chooseSubtitleTrack(subtitles, preferredLang);

  if (!selectedTrack) {
    return {
      tracks: subtitles,
      selectedTrack: null,
      sourceType: 'none',
      language: null,
      languageLabel: null,
      needLogin,
      segments: [],
    };
  }

  const subUrl = normalizeSubtitleUrl(selectedTrack.subtitle_url || selectedTrack.subtitle_url_v2 || '');
  if (!subUrl) {
    return {
      tracks: subtitles,
      selectedTrack,
      sourceType: 'none',
      language: selectedTrack.lan || null,
      languageLabel: selectedTrack.lan_doc || null,
      needLogin,
      segments: [],
    };
  }

  // Fetch subtitle JSON through adapter to avoid page CSP/CORS blocks on aisubtitle.hdslb.com
  const resp = await adapter.request({
    url: subUrl,
    method: 'GET',
    headers: { Accept: 'application/json, text/plain, */*' },
    responseType: 'text',
  });
  const payload = typeof resp.data === 'string' ? JSON.parse(resp.data) : resp.data;
  const segments = normalizeSubtitleBody(payload);
  const lan = String(selectedTrack.lan || '').toLowerCase();
  const isAi = Boolean(selectedTrack.ai_type) || lan.startsWith('ai-');

  return {
    tracks: subtitles.map((s) => ({
      lan: s.lan,
      lan_doc: s.lan_doc,
      isAi: Boolean(s.ai_type) || String(s.lan || '').toLowerCase().startsWith('ai-'),
    })),
    selectedTrack,
    sourceType: segments.length > 0 ? (isAi ? 'ai_subtitle' : 'official_subtitle') : 'none',
    language: selectedTrack.lan || null,
    languageLabel: selectedTrack.lan_doc || selectedTrack.lan || null,
    needLogin,
    segments,
  };
}

/**
 * Parse Bilibili danmaku XML, deduplicate repeated entries (bili_watch.py),
 * and compute 30-second attention hotspots (bilibili_extract.py).
 */
function parseDanmakuXml(xmlText, limit = 300) {
  const regex = /<d\s+p="([^"]*)">([\s\S]*?)<\/d>/g;
  const decodeXml = (str) =>
    str
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&amp;/g, '&')
      .replace(/&quot;/g, '"')
      .replace(/&#39;/g, "'");

  const buckets = new Map();
  const counts = new Map();
  const entries = [];
  let total = 0;

  let match;
  while ((match = regex.exec(xmlText)) !== null) {
    const pAttr = match[1];
    const text = decodeXml(match[2]).trim();
    if (!text) continue;
    total += 1;

    const firstField = pAttr.split(',')[0];
    const sec = Number.parseFloat(firstField);
    const validSec = Number.isFinite(sec) ? Math.max(0, sec) : 0;

    const bucket = Math.floor(validSec / 30) * 30;
    buckets.set(bucket, (buckets.get(bucket) || 0) + 1);

    const norm = text.replace(/\s+/g, '');
    counts.set(norm, (counts.get(norm) || 0) + 1);

    if (entries.length < limit) {
      entries.push({ time: Math.round(validSec * 1000) / 1000, text });
    }
  }

  const hotspots = [...buckets.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 6)
    .map(([start, count]) => ({
      start,
      end: start + 30,
      label: `${formatTimestamp(start)}-${formatTimestamp(start + 30)}`,
      count,
    }));

  const repeated = [...counts.entries()]
    .filter(([, count]) => count >= 2)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 15)
    .map(([text, count]) => ({ text, count }));

  return {
    total,
    entries,
    hotspots,
    repeated,
  };
}

async function fetchDanmaku(cid, adapter, limit = 300) {
  const urls = [
    `${API_ROOT}/x/v1/dm/list.so?oid=${encodeURIComponent(cid)}`,
    `https://comment.bilibili.com/${encodeURIComponent(cid)}.xml`,
  ];
  for (const url of urls) {
    try {
      const resp = await adapter.request({
        url,
        method: 'GET',
        headers: { Referer: 'https://www.bilibili.com/' },
        responseType: 'text',
      });
      if (resp?.data && typeof resp.data === 'string' && resp.data.includes('<d ')) {
        return parseDanmakuXml(resp.data, limit);
      }
    } catch {
      // Try next URL
    }
  }
  return null;
}

/**
 * Fetch DASH audio stream URLs via WBI-signed playurl API.
 * Picks the lowest-bandwidth audio track to minimize download size & upload time for ASR.
 */
async function fetchDashAudioInfo(meta) {
  const { imgKey, subKey } = await getWbiKeys();
  let url;
  const baseParams = {
    bvid: meta.bvid,
    cid: meta.cid,
    fnval: 16,
    fourk: 0,
    qn: 16,
  };
  if (imgKey && subKey) {
    url = `${API_ROOT}/x/player/wbi/playurl?${signWbiParams(baseParams, imgKey, subKey)}`;
  } else {
    url = `${API_ROOT}/x/player/playurl?bvid=${encodeURIComponent(meta.bvid)}&cid=${meta.cid}&fnval=16&fourk=0&qn=16`;
  }

  const json = await fetchBiliJson(url);
  if (json.code !== 0 || !json.data) {
    throw new Error(json.message || `获取音频流信息失败 (${json.code})`);
  }

  const audios = json.data?.dash?.audio || [];
  if (!Array.isArray(audios) || audios.length === 0) {
    throw new Error('该视频未返回可用 DASH 音频流（可能为付费/版权受限视频）');
  }

  // Sort ascending by bandwidth for smallest ASR payload
  const picked = [...audios].sort((a, b) => (a.bandwidth || 0) - (b.bandwidth || 0))[0];
  const urls = [
    picked.baseUrl || picked.base_url,
    ...(picked.backupUrl || picked.backup_url || []),
  ].filter(Boolean);

  const estimatedBytes = meta.duration > 0 && picked.bandwidth > 0
    ? Math.round((picked.bandwidth / 8) * meta.duration)
    : null;

  return {
    id: picked.id,
    urls,
    bandwidth: picked.bandwidth || 0,
    mimeType: picked.mimeType || picked.mime_type || 'audio/mp4',
    codecs: picked.codecs || '',
    estimatedBytes,
  };
}

/**
 * Download audio bytes (ArrayBuffer) with Referer handling and size guard.
 * Tries same-page fetch first (Bilibili CDN typically allows www.bilibili.com CORS),
 * then falls back to adapter.requestBinary (bypasses CORS via GM_xmlhttpRequest / MV3 background).
 */
async function downloadAudioBytes(audioInfo, adapter, maxBytes = 24 * 1024 * 1024) {
  if (!audioInfo?.urls?.length) {
    throw new Error('无可用音频流地址');
  }
  if (audioInfo.estimatedBytes && audioInfo.estimatedBytes > maxBytes * 1.35) {
    const estMB = (audioInfo.estimatedBytes / (1024 * 1024)).toFixed(1);
    const maxMB = (maxBytes / (1024 * 1024)).toFixed(0);
    throw new Error(`音频预计约 ${estMB} MB，超过上限 ${maxMB} MB；请调大设置上限或使用本地 ASR 桥接`);
  }

  let lastError = null;
  for (const url of audioInfo.urls) {
    try {
      const resp = await fetch(url, { method: 'GET' });
      if (resp.ok) {
        const lenHeader = Number(resp.headers.get('content-length') || 0);
        if (lenHeader > maxBytes) {
          throw new Error(`音频大小 ${(lenHeader / (1024 * 1024)).toFixed(1)} MB 超过上限 ${(maxBytes / (1024 * 1024)).toFixed(0)} MB`);
        }
        const buf = await resp.arrayBuffer();
        if (buf.byteLength > maxBytes) {
          throw new Error(`音频大小 ${(buf.byteLength / (1024 * 1024)).toFixed(1)} MB 超过上限 ${(maxBytes / (1024 * 1024)).toFixed(0)} MB`);
        }
        if (buf.byteLength > 0) return buf;
      }
    } catch (err) {
      if (String(err.message || '').includes('超过上限')) throw err;
      lastError = err;
    }

    if (typeof adapter?.requestBinary === 'function') {
      try {
        const buf = await adapter.requestBinary({
          url,
          headers: { Referer: 'https://www.bilibili.com/' },
          maxBytes,
        });
        if (buf && buf.byteLength > 0) {
          if (buf.byteLength > maxBytes) {
            throw new Error(`音频大小 ${(buf.byteLength / (1024 * 1024)).toFixed(1)} MB 超过上限 ${(maxBytes / (1024 * 1024)).toFixed(0)} MB`);
          }
          return buf;
        }
      } catch (err) {
        if (String(err.message || '').includes('超过上限')) throw err;
        lastError = err;
      }
    }
  }

  throw new Error(`音频下载失败：${lastError?.message || '未知网络错误'}`);
}

/**
 * Group short subtitle segments into ~18s timestamped blocks to save LLM tokens
 * while preserving accurate jumpable timestamps.
 */
function compactTranscript(segments, options = {}) {
  const { blockSeconds = 18, maxBlockChars = 220, maxChars = 24000 } = options;
  if (!Array.isArray(segments) || segments.length === 0) {
    return { text: '', truncated: false, blockCount: 0 };
  }

  const blocks = [];
  let currentStart = segments[0].start ?? 0;
  let currentTexts = [];
  let currentLen = 0;

  const flush = () => {
    if (currentTexts.length === 0) return;
    blocks.push(`[${formatTimestamp(currentStart)}] ${currentTexts.join(' ')}`);
    currentTexts = [];
    currentLen = 0;
  };

  for (const seg of segments) {
    const t = String(seg.text || '').trim();
    if (!t) continue;
    const start = Number(seg.start ?? 0);
    if (currentTexts.length > 0 && (start - currentStart >= blockSeconds || currentLen + t.length > maxBlockChars)) {
      flush();
      currentStart = start;
    } else if (currentTexts.length === 0) {
      currentStart = start;
    }
    currentTexts.push(t);
    currentLen += t.length + 1;
  }
  flush();

  let full = blocks.join('\n');
  let truncated = false;
  if (maxChars > 0 && full.length > maxChars) {
    truncated = true;
    // Keep beginning (60%) + end (40%) evenly rather than blindly cutting off the conclusion
    const headBudget = Math.floor(maxChars * 0.65);
    const tailBudget = maxChars - headBudget - 60;
    const head = full.slice(0, headBudget);
    const tail = tailBudget > 200 ? full.slice(full.length - tailBudget) : '';
    full = tail
      ? `${head}\n\n...（中间内容过长已截断，总长 ${full.length} 字符）...\n\n${tail}`
      : `${head}\n\n...（后半部分过长已截断，总长 ${full.length} 字符）...`;
  }

  return { text: full, truncated, blockCount: blocks.length };
}


/* === src/core/asr.js === */
/**
 * Audio transcription fallbacks for subtitle-less videos:
 *   1. DeepSeek Cloud ASR (POST /v1/tools/asr) — default, decodes to 16kHz mono WAV and auto-chunks at 75s
 *   2. OpenAI-compatible Cloud ASR (/audio/transcriptions: OpenAI Whisper, Groq, SiliconFlow SenseVoice)
 *   3. Optional Local ASR Bridge (reuses local bili-watch + bilibili-video-parser faster-whisper)
 */


function buildDeepSeekAsrUrl(baseUrl) {
  const clean = normalizeBaseUrl(baseUrl || 'https://api.deepseek.com/v1');
  if (/\/tools\/asr$/i.test(clean)) return clean;
  if (/\/v1$/i.test(clean)) return `${clean}/tools/asr`;
  return `${clean}/v1/tools/asr`;
}

function isDeepSeekAsrConfig(config) {
  if (!config) return false;
  if (config.asrProtocol === 'deepseek' || config.asrPreset === 'deepseek') return true;
  const url = String(config.asrBaseUrl || '');
  if (/deepseek\.com/i.test(url) || /\/tools\/asr\/?$/i.test(url)) return true;
  return false;
}

function resampleMonoLinear(samples, srcRate, targetRate = 16000) {
  if (!samples || samples.length === 0) return new Float32Array(0);
  if (srcRate === targetRate) return samples instanceof Float32Array ? samples : new Float32Array(samples);
  const ratio = srcRate / targetRate;
  const outLen = Math.max(1, Math.round(samples.length / ratio));
  const out = new Float32Array(outLen);
  for (let i = 0; i < outLen; i++) {
    const pos = i * ratio;
    const idx = Math.floor(pos);
    const frac = pos - idx;
    const a = samples[idx] ?? 0;
    const b = samples[Math.min(idx + 1, samples.length - 1)] ?? a;
    out[i] = a + (b - a) * frac;
  }
  return out;
}

function encodePcm16Wav(float32Samples, sampleRate = 16000) {
  const numSamples = float32Samples.length;
  const byteLength = 44 + numSamples * 2;
  const buffer = new ArrayBuffer(byteLength);
  const view = new DataView(buffer);

  const writeStr = (offset, str) => {
    for (let i = 0; i < str.length; i++) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };

  // Standard 44-byte RIFF/WAVE header for 16-bit mono PCM
  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + numSamples * 2, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true); // PCM chunk size
  view.setUint16(20, 1, true); // PCM format = 1
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true); // byte rate = sampleRate * channels * bytesPerSample
  view.setUint16(32, 2, true); // block align
  view.setUint16(34, 16, true); // bits per sample
  writeStr(36, 'data');
  view.setUint32(40, numSamples * 2, true);

  let offset = 44;
  for (let i = 0; i < numSamples; i++) {
    const s = Math.max(-1, Math.min(1, float32Samples[i]));
    view.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7fff, true);
    offset += 2;
  }
  return buffer;
}

function sliceAudioSamples(samples, sampleRate = 16000, chunkSeconds = 75) {
  if (!samples || samples.length === 0) return [];
  const chunkLen = Math.max(1, Math.floor(sampleRate * chunkSeconds));
  const chunks = [];
  for (let startIdx = 0; startIdx < samples.length; startIdx += chunkLen) {
    const endIdx = Math.min(startIdx + chunkLen, samples.length);
    chunks.push({
      startSec: Math.round((startIdx / sampleRate) * 1000) / 1000,
      endSec: Math.round((endIdx / sampleRate) * 1000) / 1000,
      samples: samples.subarray(startIdx, endIdx),
    });
  }
  return chunks;
}

async function decodeAudioTo16kMono(audioBytes) {
  const AudioCtx = window.AudioContext || window.webkitAudioContext;
  if (!AudioCtx) {
    throw new Error('当前浏览器不支持 Web Audio API，无法将音频转为 WAV；可切换硅基流动/Groq ASR 或本地桥接');
  }
  const targetRate = 16000;
  const ctx = new AudioCtx();
  try {
    const decoded = await ctx.decodeAudioData(audioBytes.slice(0));
    const channels = decoded.numberOfChannels || 1;
    const len = decoded.length;
    const mono = new Float32Array(len);
    if (channels === 1) {
      mono.set(decoded.getChannelData(0));
    } else {
      for (let c = 0; c < channels; c++) {
        const ch = decoded.getChannelData(c);
        for (let i = 0; i < len; i++) {
          mono[i] += ch[i];
        }
      }
      for (let i = 0; i < len; i++) {
        mono[i] /= channels;
      }
    }

    if (decoded.sampleRate === targetRate) {
      return { samples: mono, sampleRate: targetRate };
    }

    const OfflineCtx = window.OfflineAudioContext || window.webkitOfflineAudioContext;
    if (OfflineCtx) {
      try {
        const targetFrames = Math.max(1, Math.ceil(decoded.duration * targetRate));
        const off = new OfflineCtx(1, targetFrames, targetRate);
        const buf = off.createBuffer(1, mono.length, decoded.sampleRate);
        buf.getChannelData(0).set(mono);
        const src = off.createBufferSource();
        src.buffer = buf;
        src.connect(off.destination);
        src.start(0);
        const rendered = await off.startRendering();
        return { samples: rendered.getChannelData(0), sampleRate: targetRate };
      } catch {
        // Fallback to linear resampling below
      }
    }

    return {
      samples: resampleMonoLinear(mono, decoded.sampleRate, targetRate),
      sampleRate: targetRate,
    };
  } finally {
    if (typeof ctx.close === 'function') {
      ctx.close().catch(() => {});
    }
  }
}

function normalizeAsrResponse(data) {
  if (!data) return { segments: [], transcript: '' };

  if (typeof data === 'string') {
    const text = data.trim();
    return {
      segments: text ? [{ start: 0, end: 0, text }] : [],
      transcript: text,
    };
  }

  const rawSegments = Array.isArray(data.segments) ? data.segments : [];
  if (rawSegments.length > 0) {
    const segments = rawSegments
      .map((s) => ({
        start: Math.round(Number(s.start ?? 0) * 1000) / 1000,
        end: Math.round(Number(s.end ?? s.start ?? 0) * 1000) / 1000,
        text: String(s.text || '').trim(),
      }))
      .filter((s) => s.text);
    return {
      segments,
      transcript: segments.map((s) => `[${formatTimestamp(s.start)}] ${s.text}`).join('\n'),
    };
  }

  const text = String(data.text || data.transcript || '').trim();
  return {
    segments: text ? [{ start: 0, end: 0, text }] : [],
    transcript: text,
  };
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function transcribeViaDeepSeekAsr(
  audioBytes,
  meta,
  config,
  adapter,
  { onProgress, signal, concurrency = 4, decodeAudio = decodeAudioTo16kMono } = {}
) {
  const baseUrl = normalizeBaseUrl(config.asrBaseUrl || 'https://api.deepseek.com/v1');
  const apiKey = String(config.asrApiKey || config.apiKey || '').trim();
  const model = String(config.asrModel || 'deepseek-asr').trim();

  if (!baseUrl) {
    throw new Error('请先在设置中填写 DeepSeek ASR Base URL');
  }
  if (!apiKey) {
    throw new Error('请先在设置中填写 DeepSeek API Key（ASR 默认复用上方模型 Key）');
  }

  const endpoint = buildDeepSeekAsrUrl(baseUrl);
  if (typeof onProgress === 'function') {
    onProgress('正在浏览器内解码并切分 WAV 音频...');
  }
  const { samples, sampleRate } = await decodeAudio(audioBytes);
  const chunks = sliceAudioSamples(samples, sampleRate, 75);
  if (!chunks.length) {
    throw new Error('音频解码后为空，无法转写');
  }

  const workerCount = Math.min(Math.max(1, Number(concurrency) || 4), chunks.length);
  const results = new Array(chunks.length);
  let nextIndex = 0;
  let completed = 0;
  let firstError = null;

  if (typeof onProgress === 'function') {
    onProgress(`DeepSeek ASR 并发转写中（0/${chunks.length} 段，并发 ${workerCount}）...`);
  }

  async function processChunk(idx) {
    const chunk = chunks[idx];
    const wavBytes = encodePcm16Wav(chunk.samples, sampleRate);
    const filename = `${meta.bvid || 'audio'}_part${idx}.wav`;

    const upload = (fields) =>
      adapter.uploadAudio({
        url: endpoint,
        apiKey,
        audioBytes: wavBytes,
        filename,
        mimeType: 'audio/wav',
        fields,
      });

    let useModel = Boolean(model);
    let rateRetries = 0;
    let res;
    while (true) {
      if (signal?.aborted) {
        const err = new Error('aborted');
        err.name = 'AbortError';
        throw err;
      }
      try {
        res = await upload(useModel ? { model } : {});
        break;
      } catch (err) {
        const msg = String(err?.message || '');
        if (useModel && msg.includes('400') && /model/i.test(msg)) {
          useModel = false;
          continue;
        }
        if (msg.includes('429') && rateRetries < 2) {
          rateRetries += 1;
          await sleep(1500 * rateRetries);
          continue;
        }
        throw err;
      }
    }

    const payload = typeof res.data === 'string' ? JSON.parse(res.data) : res.data;
    const text = String(payload?.text || '').trim();
    if (text) {
      results[idx] = {
        start: chunk.startSec,
        end: chunk.endSec,
        text,
      };
    }

    completed += 1;
    if (typeof onProgress === 'function' && !firstError) {
      onProgress(`DeepSeek ASR 并发转写中（已完成 ${completed}/${chunks.length} 段）...`);
    }
  }

  async function worker() {
    while (true) {
      if (firstError) return;
      if (signal?.aborted) {
        const err = new Error('aborted');
        err.name = 'AbortError';
        firstError = err;
        return;
      }
      const idx = nextIndex;
      if (idx >= chunks.length) return;
      nextIndex += 1;
      try {
        await processChunk(idx);
      } catch (err) {
        if (!firstError) firstError = err;
        return;
      }
    }
  }

  await Promise.allSettled(Array.from({ length: workerCount }, () => worker()));
  if (firstError) {
    throw firstError;
  }

  const segments = results.filter(Boolean);
  if (!segments.length) {
    throw new Error('DeepSeek ASR 未返回有效文本');
  }

  return {
    sourceType: 'asr_cloud',
    language: 'auto',
    segments,
    transcript: segments.map((s) => `[${formatTimestamp(s.start)}] ${s.text}`).join('\n'),
  };
}

async function transcribeViaCloudAsr(audioBytes, meta, config, adapter, opts = {}) {
  if (isDeepSeekAsrConfig(config)) {
    return transcribeViaDeepSeekAsr(audioBytes, meta, config, adapter, opts);
  }

  const baseUrl = normalizeBaseUrl(config.asrBaseUrl || config.baseUrl);
  const apiKey = String(config.asrApiKey || config.apiKey || '').trim();
  const model = String(config.asrModel || 'whisper-1').trim();

  if (!baseUrl) {
    throw new Error('请先在设置中填写云端 ASR Base URL');
  }
  if (!apiKey) {
    throw new Error('请先在设置中填写云端 ASR API Key（未填时会回退模型 Key）');
  }
  if (!model) {
    throw new Error('请先在设置中填写云端 ASR 模型名称');
  }

  const endpoint = `${baseUrl}/audio/transcriptions`;
  const filename = `${meta.bvid || 'audio'}.m4a`;

  let res;
  try {
    res = await adapter.uploadAudio({
      url: endpoint,
      apiKey,
      audioBytes,
      filename,
      mimeType: 'audio/mp4',
      fields: {
        model,
        response_format: 'verbose_json',
      },
    });
  } catch (err) {
    // Fallback for providers (e.g. SenseVoice) that may reject verbose_json
    const msg = String(err?.message || '');
    if (msg.includes('verbose_json') || msg.includes('response_format') || msg.includes('400')) {
      res = await adapter.uploadAudio({
        url: endpoint,
        apiKey,
        audioBytes,
        filename,
        mimeType: 'audio/mp4',
        fields: {
          model,
          response_format: 'json',
        },
      });
    } else {
      throw err;
    }
  }

  const payload = typeof res.data === 'string' ? JSON.parse(res.data) : res.data;
  const normalized = normalizeAsrResponse(payload);
  if (!normalized.segments.length) {
    throw new Error('云端 ASR 未返回有效文本');
  }
  return {
    sourceType: 'asr_cloud',
    language: payload?.language || 'auto',
    segments: normalized.segments,
    transcript: normalized.transcript,
  };
}

async function checkLocalBridgeHealth(bridgeUrl, adapter) {
  const base = normalizeBaseUrl(bridgeUrl || 'http://127.0.0.1:18765');
  const resp = await adapter.request({
    url: `${base}/health`,
    method: 'GET',
    responseType: 'text',
  });
  return typeof resp.data === 'string' ? JSON.parse(resp.data) : resp.data;
}

async function transcribeViaLocalBridge(audioBytesOrNull, meta, config, adapter) {
  const base = normalizeBaseUrl(config.localBridgeUrl || 'http://127.0.0.1:18765');
  const endpoint = `${base}/transcribe`;

  let resp;
  if (audioBytesOrNull && audioBytesOrNull.byteLength > 0) {
    resp = await adapter.uploadAudio({
      url: endpoint,
      apiKey: '',
      audioBytes: audioBytesOrNull,
      filename: `${meta.bvid || 'audio'}.m4a`,
      mimeType: 'audio/mp4',
      fields: {
        bvid: meta.bvid || '',
        language: 'zh',
      },
    });
  } else {
    resp = await adapter.request({
      url: endpoint,
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      data: JSON.stringify({
        url: meta.canonicalUrl,
        bvid: meta.bvid,
        page: meta.page || 1,
        cid: meta.cid,
        language: 'zh',
      }),
      responseType: 'text',
    });
  }

  const payload = typeof resp.data === 'string' ? JSON.parse(resp.data) : resp.data;
  if (payload?.ok === false) {
    throw new Error(payload.message || '本地 ASR 桥接转写失败');
  }
  const normalized = normalizeAsrResponse(payload);
  if (!normalized.segments.length) {
    throw new Error('本地 ASR 桥接未返回有效文本');
  }
  return {
    sourceType: 'asr_local',
    language: payload?.language || 'zh',
    segments: normalized.segments,
    transcript: normalized.transcript,
  };
}


/* === src/core/llm.js === */
/**
 * Multi-protocol streaming LLM client & prompt builder.
 * Supports: OpenAI Chat Completions compatible, Google Gemini, Anthropic Claude.
 */


const SOURCE_LABELS = {
  official_subtitle: '官方/人工字幕',
  ai_subtitle: 'B站 AI 字幕',
  asr_cloud: '云端 ASR 音频转写',
  asr_local: '本地 faster-whisper 转写',
  danmaku_only: '仅弹幕（无字幕/音频文本）',
};

function getSourceLabel(sourceType) {
  return SOURCE_LABELS[sourceType] || '未知来源';
}

function buildMetadataBlock(meta, sourceType, danmaku) {
  const lines = [
    `标题：${meta.title}`,
    meta.partTitle ? `分P：P${meta.page}/${meta.totalPages} ${meta.partTitle}` : '',
    `UP主：${meta.uploader || '未知'}`,
    `时长：${formatTimestamp(meta.duration)}`,
    meta.pubdate ? `发布时间：${meta.pubdate}` : '',
    meta.tname ? `分区：${meta.tname}` : '',
    meta.tags?.length ? `标签：${meta.tags.join('、')}` : '',
    meta.desc ? `简介：${meta.desc.slice(0, 400)}` : '',
    `内容来源：${getSourceLabel(sourceType)}`,
  ].filter(Boolean);

  if (danmaku?.total > 0) {
    lines.push(`弹幕总数：${danmaku.total}`);
    if (danmaku.hotspots?.length) {
      lines.push(
        `弹幕高频时段（30s 窗口）：${danmaku.hotspots.slice(0, 4).map((h) => `${h.label}(${h.count}条)`).join('，')}`
      );
    }
    if (danmaku.repeated?.length) {
      lines.push(
        `高频重复弹幕：${danmaku.repeated.slice(0, 8).map((r) => `「${r.text}」×${r.count}`).join('、')}`
      );
    }
  }
  return lines.join('\n');
}

const SHARP_VERDICT_BLOCK = [
  '## 开头锐评',
  '必须先用客观犀利、不和稀泥的口吻，直给以下 4 项判定（每项 1-2 句，严禁脱离字幕/弹幕胡编）：',
  '- **情绪输出**：判断是不是纯情绪输出 / 贩卖焦虑 / 标题党，还是有理有据的理性分析。',
  '- **内容价值**：判断是不是毫无内容价值的水视频，直给结论（如「干货较足，值得看 / 水分偏大，看总结即可 / 纯水，建议跳过」）并说明理由。',
  '- **关键节点**：明确说明有无核心干货或转折节点；有则直接列出 [mm:ss] 节点，无则写「无明显关键节点」。',
  '- **争议内容**：明确指出有无争议观点、以偏概全、引战表达或弹幕分歧点（附 [mm:ss]）；无则写「无明显争议内容」。',
  '',
].join('\n');

function buildSummaryMessages(bundle, config, mode = 'concise') {
  const { meta, sourceType, segments, danmaku } = bundle;
  const maxChars = Number(config.maxTranscriptChars) || 24000;
  const compact = compactTranscript(segments, { maxChars });

  const metaBlock = buildMetadataBlock(meta, sourceType, config.includeDanmaku ? danmaku : null);
  const danmakuOnlyText =
    sourceType === 'danmaku_only' && danmaku?.entries?.length
      ? danmaku.entries
          .slice(0, 120)
          .map((e) => `[${formatTimestamp(e.time)}] ${e.text}`)
          .join('\n')
      : '';

  const contentBody = compact.text || danmakuOnlyText || '（未获取到字幕或转写文本）';

  const groundingRule =
    '严格原则：只能基于提供的元数据、字幕/转写和弹幕作答，绝不要根据标题臆测未提及的内容；所有关键时间点使用 [mm:ss] 格式（如 [01:25]），方便用户点击跳转。使用简洁自然的中文输出 Markdown。';

  let systemPrompt;
  if (config.customPrompt && String(config.customPrompt).trim()) {
    systemPrompt = `${String(config.customPrompt).trim()}\n\n${groundingRule}`;
  } else if (mode === 'bililens') {
    systemPrompt = [
      '你是 BiliLens 视频深度解析助手，请先给出锐评，再按五层结构输出 Markdown：',
      SHARP_VERDICT_BLOCK,
      '## 1. 来源卡',
      '简短说明视频标题、UP主、时长、文本来源与可信度（如人工字幕/AI字幕/ASR可能存在专有名词误差）。',
      '## 2. 时间轴',
      '按原视频推进顺序列出主要段落，每条以 [mm:ss] 开头概括本段内容。',
      '## 3. 论据链',
      '提炼核心观点及对应论据/数据/案例/限定条件，并附 [mm:ss] 时间戳。',
      '## 4. 互动场',
      '若提供了弹幕信息，简述观众关注点与高频时段；若无弹幕数据则略过此节。不要把观众反应当作事实证据。',
      '## 5. 洞察层',
      '总结核心结论、实际启示，以及信息不足或待验证之处（明确标注为推断）。',
      '',
      groundingRule,
    ].join('\n');
  } else if (mode === 'study') {
    systemPrompt = [
      '你是高效学习笔记助手，请先给出锐评，再将视频整理为便于复习的结构化 Markdown 笔记：',
      SHARP_VERDICT_BLOCK,
      '## 核心主旨',
      '用 1-2 句话概括视频最关键的结论或目标。',
      '## 知识框架与要点',
      '分主题列出关键概念、步骤、公式或方法，附 [mm:ss] 时间戳。',
      '## 关键案例 / 数据',
      '保留视频中出现的具体数字、对比、工具名和案例。',
      '## 行动建议 / 复习自测',
      '提炼 3 条可执行建议或自测问题。',
      '',
      groundingRule,
    ].join('\n');
  } else {
    systemPrompt = [
      '你是专业的 B 站视频总结助手，请先给出锐评，再输出清晰易读的精炼 Markdown 总结：',
      SHARP_VERDICT_BLOCK,
      '## 一句话总结',
      '直接说清视频的核心结论。',
      '## 核心要点',
      '按逻辑提炼 4-7 条要点，每条简洁有力并附 [mm:ss] 时间戳。',
      '## 章节速览',
      '按时间顺序列出 3-6 个主要分段（[mm:ss] 主题：一句话说明）。',
      sourceType === 'danmaku_only'
        ? '注意：当前仅获取到弹幕，请在开头明确提醒“无字幕，以下仅基于弹幕线索归纳”。'
        : '',
      '',
      groundingRule,
    ]
      .filter(Boolean)
      .join('\n');
  }

  const userPrompt = [
    '### 视频元数据',
    metaBlock,
    '',
    sourceType === 'danmaku_only' ? '### 弹幕样本' : '### 字幕/转写正文（带时间戳）',
    contentBody,
    compact.truncated ? '\n（提示：原文较长，已保留前段与尾段）' : '',
  ]
    .filter(Boolean)
    .join('\n');

  return [
    { role: 'system', content: systemPrompt },
    { role: 'user', content: userPrompt },
  ];
}

function buildFollowupMessages(bundle, summaryText, history, question) {
  const { meta, sourceType, segments, danmaku } = bundle;
  const compact = compactTranscript(segments, { maxChars: 16000 });
  const sections = [
    `你是 B 站视频「${meta.title}」（UP主：${meta.uploader || '未知'}，来源：${getSourceLabel(sourceType)}）的问答助手。`,
    '请仅基于下方视频正文、弹幕信息和已有总结回答用户提问，引用关键时间点时使用 [mm:ss] 格式；如果视频未提及，请直接说明“视频中未提及”。',
  ];

  if (summaryText && String(summaryText).trim()) {
    sections.push('', '【已有总结】', String(summaryText).slice(0, 3000));
  }

  if (danmaku?.total > 0) {
    const dmLines = [`弹幕总数：${danmaku.total}`];
    if (danmaku.hotspots?.length) {
      dmLines.push(
        `高频时段：${danmaku.hotspots.slice(0, 4).map((h) => `${h.label}(${h.count}条)`).join('，')}`
      );
    }
    if (danmaku.repeated?.length) {
      dmLines.push(
        `高频重复弹幕：${danmaku.repeated.slice(0, 8).map((r) => `「${r.text}」×${r.count}`).join('、')}`
      );
    }
    sections.push('', '【弹幕互动信号】', dmLines.join('\n'));
  }

  const danmakuOnlyText =
    !compact.text && danmaku?.entries?.length
      ? danmaku.entries
          .slice(0, 120)
          .map((e) => `[${formatTimestamp(e.time)}] ${e.text}`)
          .join('\n')
      : '';

  sections.push('', '【视频正文】', compact.text || danmakuOnlyText || '（无字幕正文）');

  const messages = [{ role: 'system', content: sections.join('\n') }];
  for (const item of history.slice(-8)) {
    messages.push({ role: item.role, content: item.content });
  }
  messages.push({ role: 'user', content: question });
  return messages;
}

/**
 * Parse a single JSON chunk from an SSE stream or non-streaming response.
 */
function parseSseDelta(protocol, jsonChunk) {
  if (!jsonChunk || typeof jsonChunk !== 'object') return '';

  if (protocol === 'gemini') {
    const parts = jsonChunk?.candidates?.[0]?.content?.parts;
    if (!Array.isArray(parts)) return '';
    return parts
      .filter((p) => !p?.thought && typeof p?.text === 'string')
      .map((p) => p.text)
      .join('');
  }

  if (protocol === 'anthropic') {
    if (jsonChunk.type === 'content_block_delta' && typeof jsonChunk.delta?.text === 'string') {
      return jsonChunk.delta.text;
    }
    if (Array.isArray(jsonChunk.content)) {
      return jsonChunk.content.map((c) => (typeof c?.text === 'string' ? c.text : '')).join('');
    }
    return '';
  }

  // OpenAI compatible default
  const choice = jsonChunk?.choices?.[0];
  if (!choice) return '';
  if (typeof choice.delta?.content === 'string') {
    return choice.delta.content;
  }
  if (typeof choice.message?.content === 'string') {
    return choice.message.content;
  }
  return '';
}

function parseSseFinishReason(protocol, jsonChunk) {
  if (!jsonChunk || typeof jsonChunk !== 'object') return '';
  if (protocol === 'gemini') {
    return jsonChunk?.candidates?.[0]?.finishReason || '';
  }
  if (protocol === 'anthropic') {
    if (jsonChunk.type === 'message_delta' && jsonChunk.delta?.stop_reason) {
      return jsonChunk.delta.stop_reason;
    }
    return jsonChunk.stop_reason || '';
  }
  return jsonChunk?.choices?.[0]?.finish_reason || '';
}

function isLengthTruncated(reason) {
  return reason === 'length' || reason === 'max_tokens' || reason === 'MAX_TOKENS';
}

function buildContinueMessages(originalMessages, partialText) {
  const base = Array.isArray(originalMessages) ? [...originalMessages] : [];
  return [
    ...base,
    { role: 'assistant', content: String(partialText || '') },
    { role: 'user', content: '上一条回复被截断了，请直接从断开的位置无缝继续写完剩余内容，不要重复前面已写过的部分。' },
  ];
}

function buildLlmRequest(messages, config, stream = true) {
  const protocol = config.protocol || 'openai';
  const baseUrl = normalizeBaseUrl(config.baseUrl);
  const apiKey = String(config.apiKey || '').trim();
  const model = String(config.model || '').trim();
  const temperature = Number.isFinite(Number(config.temperature)) ? Number(config.temperature) : 0.3;
  const rawMax = Number(config.maxTokens);
  const hasExplicitMax = Number.isFinite(rawMax) && rawMax > 0;

  if (protocol === 'gemini') {
    const systemMsg = messages.find((m) => m.role === 'system');
    const contents = messages
      .filter((m) => m.role !== 'system')
      .map((m) => ({
        role: m.role === 'assistant' ? 'model' : 'user',
        parts: [{ text: m.content }],
      }));
    const action = stream ? 'streamGenerateContent?alt=sse&' : 'generateContent?';
    const url = `${baseUrl}/models/${encodeURIComponent(model)}:${action}key=${encodeURIComponent(apiKey)}`;
    const generationConfig = { temperature };
    if (hasExplicitMax) {
      generationConfig.maxOutputTokens = rawMax;
    }
    const body = { contents, generationConfig };
    if (systemMsg) {
      body.systemInstruction = { parts: [{ text: systemMsg.content }] };
    }
    return {
      url,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    };
  }

  if (protocol === 'anthropic') {
    const systemMsg = messages.find((m) => m.role === 'system');
    const conv = messages
      .filter((m) => m.role !== 'system')
      .map((m) => ({ role: m.role === 'assistant' ? 'assistant' : 'user', content: m.content }));
    const body = {
      model,
      max_tokens: hasExplicitMax ? rawMax : 8192,
      temperature,
      stream,
      messages: conv,
    };
    if (systemMsg) body.system = systemMsg.content;
    return {
      url: `${baseUrl}/messages`,
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': apiKey,
        'anthropic-version': '2023-06-01',
      },
      body: JSON.stringify(body),
    };
  }

  // OpenAI compatible
  const headers = { 'Content-Type': 'application/json' };
  if (apiKey) headers.Authorization = `Bearer ${apiKey}`;
  const payload = {
    model,
    messages,
    temperature,
    stream,
  };
  if (hasExplicitMax) {
    payload.max_tokens = rawMax;
  }
  return {
    url: `${baseUrl}/chat/completions`,
    headers,
    body: JSON.stringify(payload),
  };
}

/**
 * Stream chat completions via platform adapter.
 * Handles incremental SSE parsing, finish_reason tracking, and plain JSON fallback.
 */
async function streamChat(messages, config, adapter, { onDelta, onMeta, signal } = {}) {
  const protocol = config.protocol || 'openai';
  const req = buildLlmRequest(messages, config, true);

  let fullText = '';
  let lineBuffer = '';
  let rawAll = '';
  let sawSseData = false;
  let finishReason = '';

  const consumeChunk = (chunkText) => {
    rawAll += chunkText;
    lineBuffer += chunkText;
    const lines = lineBuffer.split(/\r?\n/);
    lineBuffer = lines.pop() || '';

    for (const rawLine of lines) {
      const line = rawLine.trim();
      if (!line || !line.startsWith('data:')) continue;
      sawSseData = true;
      const dataStr = line.slice(5).trim();
      if (!dataStr || dataStr === '[DONE]') continue;
      try {
        const json = JSON.parse(dataStr);
        if (json.error) {
          throw new Error(json.error.message || JSON.stringify(json.error));
        }
        const reason = parseSseFinishReason(protocol, json);
        if (reason) finishReason = reason;
        const delta = parseSseDelta(protocol, json);
        if (delta) {
          fullText += delta;
          if (typeof onDelta === 'function') onDelta(delta, fullText);
        }
      } catch (err) {
        if (err.message && rawLine.includes('"error"')) throw err;
      }
    }
  };

  await adapter.streamRequest({
    url: req.url,
    method: 'POST',
    headers: req.headers,
    body: req.body,
    signal,
    onChunk: consumeChunk,
  });

  // Flush trailing buffer line if server didn't end with newline
  if (lineBuffer.trim().startsWith('data:')) {
    consumeChunk('\n');
  }

  // Fallback: server returned a single JSON object instead of SSE
  if (!sawSseData && rawAll.trim()) {
    try {
      const parsed = JSON.parse(rawAll);
      if (parsed.error) {
        throw new Error(parsed.error.message || JSON.stringify(parsed.error));
      }
      const reason = parseSseFinishReason(protocol, parsed);
      if (reason) finishReason = reason;
      const delta = parseSseDelta(protocol, parsed);
      if (delta) {
        fullText = delta;
        if (typeof onDelta === 'function') onDelta(delta, fullText);
      }
    } catch (err) {
      if (!fullText) throw err;
    }
  }

  if (typeof onMeta === 'function') {
    onMeta({ finishReason, truncated: isLengthTruncated(finishReason) });
  }

  return fullText;
}

async function testConnection(config, adapter) {
  const start = Date.now();
  const req = buildLlmRequest(
    [{ role: 'user', content: '请只回复 OK' }],
    { ...config, maxTokens: 16, temperature: 0 },
    false
  );
  const resp = await adapter.request({
    url: req.url,
    method: 'POST',
    headers: req.headers,
    data: req.body,
    responseType: 'text',
  });
  const text = typeof resp.data === 'string' ? resp.data : JSON.stringify(resp.data);
  const parsed = JSON.parse(text);
  if (parsed.error) {
    throw new Error(parsed.error.message || JSON.stringify(parsed.error));
  }
  const reply = parseSseDelta(config.protocol || 'openai', parsed).trim() || 'OK';
  return {
    ok: true,
    latencyMs: Date.now() - start,
    reply,
  };
}


/* === src/ui/markdown.js === */
/**
 * Safe lightweight Markdown renderer with clickable Bilibili timestamp pills.
 * Escapes all HTML before applying formatting rules to prevent XSS.
 */

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function parseTimestampToSeconds(label) {
  const parts = String(label || '').split(':').map((n) => Number.parseInt(n, 10));
  if (parts.some((n) => Number.isNaN(n) || n < 0)) return null;
  if (parts.length === 2) {
    return parts[0] * 60 + parts[1];
  }
  if (parts.length === 3) {
    return parts[0] * 3600 + parts[1] * 60 + parts[2];
  }
  return null;
}

function makeTsButton(ts) {
  const sec = parseTimestampToSeconds(ts);
  if (sec === null) return ts;
  return `<button type="button" class="bs-ts" data-sec="${sec}" title="跳转到 ${ts}">${ts}</button>`;
}

function linkifyTimestamps(escapedText) {
  // Match bracketed ranges [00:00-00:30] / ［00:00 - 00:30］ first
  let out = escapedText.replace(
    /[\[［](\d{1,2}:\d{2}(?::\d{2})?)\s*[-~—–到至]\s*(\d{1,2}:\d{2}(?::\d{2})?)[\]］]/g,
    (_, startTs, endTs) => `${makeTsButton(startTs)}-${makeTsButton(endTs)}`
  );
  // Match single [mm:ss] or [h:mm:ss] (including fullwidth brackets ［01:23］)
  out = out.replace(
    /[\[［](\d{1,2}:\d{2}(?::\d{2})?)[\]］]/g,
    (_, ts) => makeTsButton(ts)
  );
  return out;
}

function renderInline(raw) {
  // Protect inline code spans, while unwrapping backticked timestamps like `[00:37]` or `[00:00]-[00:30]`
  const codes = [];
  let text = escapeHtml(raw).replace(/`([^`\n]+)`/g, (_, code) => {
    const trimmed = code.trim();
    // Sole timestamp inside backticks: `00:37`, `[00:37]`, `［1:02:03］`
    const singleTs = trimmed.match(/^[\[［]?(\d{1,2}:\d{2}(?::\d{2})?)[\]］]?$/);
    if (singleTs) {
      return makeTsButton(singleTs[1]);
    }
    // Sole timestamp range inside backticks: `00:00-00:30`, `[00:00]-[00:30]`, `[00:00-00:30]`
    const rangeTs = trimmed.match(
      /^[\[［]?(\d{1,2}:\d{2}(?::\d{2})?)[\]］]?\s*[-~—–到至]\s*[\[［]?(\d{1,2}:\d{2}(?::\d{2})?)[\]］]?$/
    );
    if (rangeTs) {
      return `${makeTsButton(rangeTs[1])}-${makeTsButton(rangeTs[2])}`;
    }

    // If a code span contains bracketed timestamps (e.g. `[00:37] 主题`), keep them clickable inside
    const inner = linkifyTimestamps(code);
    const idx = codes.length;
    codes.push(`<code>${inner}</code>`);
    return `\u0000CODE${idx}\u0000`;
  });

  // Links [label](https://...)
  text = text.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>');
  // Bold + italic
  text = text.replace(/\*\*\*([^*]+)\*\*\*/g, '<strong><em>$1</em></strong>');
  text = text.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  text = text.replace(/(?<!\*)\*([^*\n]+)\*(?!\*)/g, '<em>$1</em>');
  // Timestamp buttons
  text = linkifyTimestamps(text);

  // Restore inline code
  text = text.replace(/\u0000CODE(\d+)\u0000/g, (_, idx) => codes[Number(idx)] || '');
  return text;
}

function splitTableRow(line) {
  const trimmed = line.trim().replace(/^\|/, '').replace(/\|$/, '');
  return trimmed.split('|').map((cell) => cell.trim());
}

function renderMarkdown(markdownText) {
  if (!markdownText) return '';
  const source = String(markdownText).replace(/\r\n/g, '\n');

  // Extract fenced code blocks before line processing
  const codeBlocks = [];
  const textWithPlaceholders = source.replace(/```([a-zA-Z0-9_-]*)\n([\s\S]*?)```/g, (_, lang, code) => {
    const idx = codeBlocks.length;
    const langAttr = lang ? ` data-lang="${escapeHtml(lang)}"` : '';
    codeBlocks.push(`<pre class="bs-pre"><code${langAttr}>${escapeHtml(code.replace(/\n$/, ''))}</code></pre>`);
    return `\n\u0000BLOCK${idx}\u0000\n`;
  });

  const lines = textWithPlaceholders.split('\n');
  const html = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();

    if (!trimmed) {
      i += 1;
      continue;
    }

    const blockMatch = trimmed.match(/^\u0000BLOCK(\d+)\u0000$/);
    if (blockMatch) {
      html.push(codeBlocks[Number(blockMatch[1])] || '');
      i += 1;
      continue;
    }

    // Horizontal rule
    if (/^(-{3,}|\*{3,}|_{3,})$/.test(trimmed)) {
      html.push('<hr class="bs-hr">');
      i += 1;
      continue;
    }

    // Headings
    const hMatch = trimmed.match(/^(#{1,4})\s+(.*)$/);
    if (hMatch) {
      const level = Math.min(4, hMatch[1].length);
      html.push(`<h${level} class="bs-h${level}">${renderInline(hMatch[2])}</h${level}>`);
      i += 1;
      continue;
    }

    // Blockquote
    if (trimmed.startsWith('>')) {
      const qLines = [];
      while (i < lines.length && lines[i].trim().startsWith('>')) {
        qLines.push(lines[i].trim().replace(/^>\s?/, ''));
        i += 1;
      }
      html.push(`<blockquote class="bs-quote">${qLines.map(renderInline).join('<br>')}</blockquote>`);
      continue;
    }

    // Markdown table
    if (
      trimmed.includes('|') &&
      i + 1 < lines.length &&
      /^\s*\|?[\s:-]+\|[\s|:-]+\|?\s*$/.test(lines[i + 1])
    ) {
      const headers = splitTableRow(trimmed);
      i += 2;
      const rows = [];
      while (i < lines.length && lines[i].trim().includes('|') && lines[i].trim() !== '') {
        rows.push(splitTableRow(lines[i]));
        i += 1;
      }
      const thead = `<thead><tr>${headers.map((h) => `<th>${renderInline(h)}</th>`).join('')}</tr></thead>`;
      const tbody = `<tbody>${rows
        .map((r) => `<tr>${headers.map((_, ci) => `<td>${renderInline(r[ci] ?? '')}</td>`).join('')}</tr>`)
        .join('')}</tbody>`;
      html.push(`<div class="bs-table-wrap"><table class="bs-table">${thead}${tbody}</table></div>`);
      continue;
    }

    // Unordered list
    if (/^[-*+]\s+/.test(trimmed)) {
      const items = [];
      while (i < lines.length && /^\s*[-*+]\s+/.test(lines[i])) {
        items.push(lines[i].trim().replace(/^[-*+]\s+/, ''));
        i += 1;
      }
      html.push(`<ul class="bs-list">${items.map((it) => `<li>${renderInline(it)}</li>`).join('')}</ul>`);
      continue;
    }

    // Ordered list
    if (/^\d+\.\s+/.test(trimmed)) {
      const items = [];
      while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i])) {
        items.push(lines[i].trim().replace(/^\d+\.\s+/, ''));
        i += 1;
      }
      html.push(`<ol class="bs-list bs-ol">${items.map((it) => `<li>${renderInline(it)}</li>`).join('')}</ol>`);
      continue;
    }

    // Paragraph (merge consecutive plain lines)
    const pLines = [];
    while (
      i < lines.length &&
      lines[i].trim() !== '' &&
      !/^(#{1,4}\s+|>\s?|[-*+]\s+|\d+\.\s+|(-{3,}|\*{3,}|_{3,})$|\u0000BLOCK\d+\u0000$)/.test(lines[i].trim())
    ) {
      pLines.push(lines[i].trim());
      i += 1;
    }
    html.push(`<p class="bs-p">${pLines.map(renderInline).join('<br>')}</p>`);
  }

  return html.join('\n');
}


/* === src/ui/panel.js === */
/**
 * Bilibili AI Summary Shadow DOM UI panel & controller.
 * Shared identically by both Tampermonkey userscript and Chrome/Edge MV3 extension.
 */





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

function createSummaryApp(adapter, cssText) {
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


/* === src/adapters/userscript.js === */
/**
 * Tampermonkey / Violentmonkey adapter.
 * Routes all cross-origin requests (hdslb subtitles, LLM API, ASR upload, local bridge)
 * through GM_xmlhttpRequest to bypass Bilibili CSP/CORS restrictions.
 */


function createUserscriptAdapter() {
  return {
    async getValue(key, fallback) {
      try {
        const raw = GM_getValue(key, undefined);
        if (raw === undefined) return fallback;
        if (typeof raw === 'string') {
          try {
            return JSON.parse(raw);
          } catch {
            return raw;
          }
        }
        return raw;
      } catch {
        return fallback;
      }
    },

    async setValue(key, value) {
      GM_setValue(key, value);
    },

    async getConfig() {
      return this.getValue(STORAGE_KEY, null);
    },

    async setConfig(cfg) {
      GM_setValue(STORAGE_KEY, cfg);
    },

    request({ url, method = 'GET', headers = {}, data, responseType = 'text', timeout = 30000 }) {
      return new Promise((resolve, reject) => {
        GM_xmlhttpRequest({
          method,
          url,
          headers,
          data,
          responseType,
          timeout,
          onload: (res) => {
            if (res.status >= 200 && res.status < 300) {
              resolve({ status: res.status, data: res.responseText || res.response, headers: res.responseHeaders });
            } else {
              const snippet = String(res.responseText || '').slice(0, 260);
              reject(new Error(`HTTP ${res.status}${snippet ? `: ${snippet}` : ''}`));
            }
          },
          onerror: () => reject(new Error(`网络请求失败: ${url}`)),
          ontimeout: () => reject(new Error(`请求超时: ${url}`)),
        });
      });
    },

    requestBinary({ url, headers = {}, timeout = 90000 }) {
      return new Promise((resolve, reject) => {
        GM_xmlhttpRequest({
          method: 'GET',
          url,
          headers,
          responseType: 'arraybuffer',
          timeout,
          onload: (res) => {
            if (res.status >= 200 && res.status < 300 && res.response) {
              resolve(res.response);
            } else {
              reject(new Error(`音频下载 HTTP ${res.status}`));
            }
          },
          onerror: () => reject(new Error('音频下载网络错误')),
          ontimeout: () => reject(new Error('音频下载超时')),
        });
      });
    },

    uploadAudio({ url, apiKey, audioBytes, filename, mimeType = 'audio/mp4', fields = {}, timeout = 180000 }) {
      return new Promise((resolve, reject) => {
        const form = new FormData();
        const blob = new Blob([audioBytes], { type: mimeType });
        form.append('file', blob, filename || 'audio.m4a');
        for (const [k, v] of Object.entries(fields)) {
          if (v !== undefined && v !== null && v !== '') {
            form.append(k, String(v));
          }
        }
        const headers = {};
        if (apiKey) headers.Authorization = `Bearer ${apiKey}`;

        GM_xmlhttpRequest({
          method: 'POST',
          url,
          headers,
          data: form,
          timeout,
          onload: (res) => {
            if (res.status >= 200 && res.status < 300) {
              resolve({ status: res.status, data: res.responseText });
            } else {
              const snippet = String(res.responseText || '').slice(0, 300);
              reject(new Error(`ASR HTTP ${res.status}: ${snippet}`));
            }
          },
          onerror: () => reject(new Error(`ASR 上传网络失败: ${url}`)),
          ontimeout: () => reject(new Error('ASR 转写请求超时')),
        });
      });
    },

    streamRequest({ url, method = 'POST', headers = {}, body, signal, onChunk, timeout = 120000 }) {
      return new Promise((resolve, reject) => {
        if (signal?.aborted) {
          const err = new Error('aborted');
          err.name = 'AbortError';
          reject(err);
          return;
        }

        let lastLen = 0;
        let settled = false;

        const handle = GM_xmlhttpRequest({
          method,
          url,
          headers,
          data: body,
          responseType: 'text',
          timeout,
          onprogress: (res) => {
            if (settled) return;
            const text = res.responseText || '';
            if (text.length > lastLen) {
              const delta = text.slice(lastLen);
              lastLen = text.length;
              try {
                if (onChunk) onChunk(delta);
              } catch (err) {
                settled = true;
                handle?.abort?.();
                reject(err);
              }
            }
          },
          onload: (res) => {
            if (settled) return;
            settled = true;
            if (signal) signal.removeEventListener('abort', onAbort);
            if (res.status >= 200 && res.status < 300) {
              const text = res.responseText || '';
              if (text.length > lastLen) {
                try {
                  if (onChunk) onChunk(text.slice(lastLen));
                } catch (err) {
                  reject(err);
                  return;
                }
              }
              resolve();
            } else {
              const snippet = String(res.responseText || '').slice(0, 320);
              reject(new Error(`模型接口 HTTP ${res.status}${snippet ? `: ${snippet}` : ''}`));
            }
          },
          onerror: () => {
            if (settled) return;
            settled = true;
            if (signal) signal.removeEventListener('abort', onAbort);
            reject(new Error('模型接口网络错误，请检查 Base URL 或域名授权'));
          },
          ontimeout: () => {
            if (settled) return;
            settled = true;
            if (signal) signal.removeEventListener('abort', onAbort);
            reject(new Error('模型接口响应超时'));
          },
        });

        const onAbort = () => {
          if (settled) return;
          settled = true;
          try {
            handle?.abort?.();
          } catch {
            // ignore
          }
          const err = new Error('aborted');
          err.name = 'AbortError';
          reject(err);
        };
        if (signal) signal.addEventListener('abort', onAbort, { once: true });
      });
    },

    registerMenus({ openSettings, triggerSummary }) {
      if (typeof GM_registerMenuCommand === 'function') {
        GM_registerMenuCommand('一键总结当前 B站视频', triggerSummary);
        GM_registerMenuCommand('打开 B站总结设置（API Key）', openSettings);
      }
    },
  };
}

const app = createSummaryApp(createUserscriptAdapter(), ":host {\n  all: initial;\n  display: block;\n  font-family: -apple-system, BlinkMacSystemFont, \"PingFang SC\", \"Hiragino Sans GB\", \"Microsoft YaHei\", \"Segoe UI\", sans-serif;\n  font-size: 13px;\n  line-height: 1.55;\n  color: var(--bs-text);\n  margin-bottom: 14px;\n  box-sizing: border-box;\n\n  --bs-bg: #ffffff;\n  --bs-bg-soft: #f6f7f8;\n  --bs-bg-hover: #edf0f3;\n  --bs-border: #e3e5e7;\n  --bs-text: #18191c;\n  --bs-text-2: #61666d;\n  --bs-text-3: #9499a0;\n  --bs-accent: #fb7299;\n  --bs-accent-2: #00aeec;\n  --bs-accent-soft: #fff0f4;\n  --bs-blue-soft: #e6f7fd;\n  --bs-ok: #1f9d55;\n  --bs-ok-soft: #e8f8ef;\n  --bs-warn: #d97706;\n  --bs-warn-soft: #fff6e5;\n  --bs-err: #d93025;\n  --bs-err-soft: #fdeceb;\n  --bs-shadow: 0 2px 10px rgba(0, 0, 0, 0.05);\n  --bs-radius: 10px;\n}\n\n:host(.dark) {\n  --bs-bg: #1f2024;\n  --bs-bg-soft: #2a2c32;\n  --bs-bg-hover: #353841;\n  --bs-border: #3a3d46;\n  --bs-text: #e7e8ea;\n  --bs-text-2: #a8adb5;\n  --bs-text-3: #7d828c;\n  --bs-accent-soft: rgba(251, 114, 153, 0.16);\n  --bs-blue-soft: rgba(0, 174, 236, 0.16);\n  --bs-ok-soft: rgba(31, 157, 85, 0.18);\n  --bs-warn-soft: rgba(217, 119, 6, 0.18);\n  --bs-err-soft: rgba(217, 48, 37, 0.18);\n  --bs-shadow: 0 4px 16px rgba(0, 0, 0, 0.3);\n}\n\n:host(.floating) {\n  position: fixed;\n  right: 18px;\n  bottom: 84px;\n  width: 360px;\n  max-width: calc(100vw - 24px);\n  z-index: 99999;\n  margin-bottom: 0;\n}\n\n*, *::before, *::after {\n  box-sizing: border-box;\n}\n\n.bs-card {\n  background: var(--bs-bg);\n  border: 1px solid var(--bs-border);\n  border-radius: var(--bs-radius);\n  box-shadow: var(--bs-shadow);\n  overflow: hidden;\n}\n\n.bs-header {\n  display: flex;\n  align-items: center;\n  justify-content: space-between;\n  gap: 8px;\n  padding: 10px 12px;\n  background: var(--bs-bg-soft);\n  border-bottom: 1px solid var(--bs-border);\n}\n\n.bs-brand {\n  display: flex;\n  align-items: center;\n  gap: 7px;\n  font-weight: 600;\n  font-size: 13.5px;\n  color: var(--bs-text);\n  min-width: 0;\n}\n\n.bs-logo {\n  width: 20px;\n  height: 20px;\n  border-radius: 6px;\n  background: linear-gradient(135deg, #fb7299 0%, #00aeec 100%);\n  color: #fff;\n  display: inline-flex;\n  align-items: center;\n  justify-content: center;\n  font-size: 11px;\n  font-weight: 700;\n  flex-shrink: 0;\n}\n\n.bs-badge {\n  font-size: 11px;\n  font-weight: 500;\n  padding: 1px 6px;\n  border-radius: 999px;\n  background: var(--bs-blue-soft);\n  color: var(--bs-accent-2);\n  white-space: nowrap;\n  overflow: hidden;\n  text-overflow: ellipsis;\n  max-width: 118px;\n}\n\n.bs-badge.ok {\n  background: var(--bs-ok-soft);\n  color: var(--bs-ok);\n}\n\n.bs-badge.warn {\n  background: var(--bs-warn-soft);\n  color: var(--bs-warn);\n}\n\n.bs-badge.err {\n  background: var(--bs-err-soft);\n  color: var(--bs-err);\n}\n\n.bs-icon-actions {\n  display: flex;\n  align-items: center;\n  gap: 4px;\n  flex-shrink: 0;\n}\n\n.bs-icon-btn {\n  border: none;\n  background: transparent;\n  color: var(--bs-text-2);\n  width: 26px;\n  height: 26px;\n  border-radius: 6px;\n  display: inline-flex;\n  align-items: center;\n  justify-content: center;\n  cursor: pointer;\n  font-size: 14px;\n  transition: background 0.15s, color 0.15s;\n}\n\n.bs-icon-btn:hover {\n  background: var(--bs-bg-hover);\n  color: var(--bs-text);\n}\n\n.bs-icon-btn.active {\n  background: var(--bs-accent-soft);\n  color: var(--bs-accent);\n}\n\n.bs-body {\n  padding: 10px 12px 12px;\n}\n\n.bs-body.collapsed {\n  display: none;\n}\n\n.bs-controls {\n  display: flex;\n  align-items: center;\n  gap: 6px;\n  margin-bottom: 8px;\n}\n\n.bs-tabs {\n  display: flex;\n  flex: 1;\n  background: var(--bs-bg-soft);\n  border-radius: 7px;\n  padding: 2px;\n  gap: 2px;\n}\n\n.bs-tab {\n  flex: 1;\n  border: none;\n  background: transparent;\n  color: var(--bs-text-2);\n  font-size: 12px;\n  font-weight: 500;\n  padding: 5px 4px;\n  border-radius: 5px;\n  cursor: pointer;\n  white-space: nowrap;\n  transition: all 0.15s;\n}\n\n.bs-tab:hover {\n  color: var(--bs-text);\n}\n\n.bs-tab.active {\n  background: var(--bs-bg);\n  color: var(--bs-text);\n  box-shadow: 0 1px 2px rgba(0, 0, 0, 0.08);\n}\n\n.bs-btn {\n  border: 1px solid var(--bs-border);\n  background: var(--bs-bg);\n  color: var(--bs-text);\n  font-size: 12px;\n  font-weight: 500;\n  padding: 5px 10px;\n  border-radius: 7px;\n  cursor: pointer;\n  display: inline-flex;\n  align-items: center;\n  justify-content: center;\n  gap: 5px;\n  white-space: nowrap;\n  transition: all 0.15s;\n}\n\n.bs-btn:hover:not(:disabled) {\n  background: var(--bs-bg-hover);\n}\n\n.bs-btn:disabled {\n  opacity: 0.55;\n  cursor: not-allowed;\n}\n\n.bs-btn-primary {\n  background: var(--bs-accent);\n  border-color: var(--bs-accent);\n  color: #fff;\n  font-weight: 600;\n}\n\n.bs-btn-primary:hover:not(:disabled) {\n  filter: brightness(0.95);\n  background: var(--bs-accent);\n}\n\n.bs-btn-stop {\n  background: var(--bs-err-soft);\n  border-color: transparent;\n  color: var(--bs-err);\n}\n\n.bs-btn-sm {\n  font-size: 11.5px;\n  padding: 3px 8px;\n  border-radius: 6px;\n}\n\n.bs-status {\n  display: flex;\n  align-items: center;\n  gap: 6px;\n  padding: 6px 8px;\n  border-radius: 6px;\n  font-size: 12px;\n  margin-bottom: 8px;\n  background: var(--bs-bg-soft);\n  color: var(--bs-text-2);\n}\n\n.bs-status.info {\n  background: var(--bs-blue-soft);\n  color: var(--bs-accent-2);\n}\n\n.bs-status.warn {\n  background: var(--bs-warn-soft);\n  color: var(--bs-warn);\n}\n\n.bs-status.err {\n  background: var(--bs-err-soft);\n  color: var(--bs-err);\n}\n\n.bs-status.ok {\n  background: var(--bs-ok-soft);\n  color: var(--bs-ok);\n}\n\n.bs-spinner {\n  width: 12px;\n  height: 12px;\n  border: 2px solid currentColor;\n  border-right-color: transparent;\n  border-radius: 50%;\n  animation: bs-spin 0.7s linear infinite;\n  flex-shrink: 0;\n}\n\n@keyframes bs-spin {\n  to { transform: rotate(360deg); }\n}\n\n.bs-content-wrap {\n  max-height: 520px;\n  overflow-y: auto;\n  padding-right: 2px;\n}\n\n.bs-content-wrap::-webkit-scrollbar {\n  width: 5px;\n}\n\n.bs-content-wrap::-webkit-scrollbar-thumb {\n  background: var(--bs-border);\n  border-radius: 99px;\n}\n\n.bs-empty {\n  padding: 18px 10px;\n  text-align: center;\n  color: var(--bs-text-2);\n  background: var(--bs-bg-soft);\n  border-radius: 8px;\n  border: 1px dashed var(--bs-border);\n}\n\n.bs-empty-title {\n  font-weight: 600;\n  color: var(--bs-text);\n  margin-bottom: 4px;\n}\n\n.bs-empty-sub {\n  font-size: 12px;\n  color: var(--bs-text-3);\n  margin-bottom: 10px;\n}\n\n.bs-md {\n  color: var(--bs-text);\n  font-size: 13px;\n  line-height: 1.62;\n  word-break: break-word;\n}\n\n.bs-md .bs-h1, .bs-md .bs-h2, .bs-md .bs-h3, .bs-md .bs-h4 {\n  margin: 11px 0 5px;\n  font-weight: 650;\n  line-height: 1.35;\n  color: var(--bs-text);\n}\n\n.bs-md .bs-h1 { font-size: 15px; }\n.bs-md .bs-h2 {\n  font-size: 13.5px;\n  padding-left: 7px;\n  border-left: 3px solid var(--bs-accent);\n}\n.bs-md .bs-h3, .bs-md .bs-h4 { font-size: 13px; }\n.bs-md > :first-child { margin-top: 2px; }\n\n.bs-md .bs-p { margin: 5px 0; }\n\n.bs-md .bs-list {\n  margin: 5px 0 8px;\n  padding-left: 18px;\n}\n\n.bs-md .bs-list li {\n  margin: 3px 0;\n}\n\n.bs-md .bs-quote {\n  margin: 6px 0;\n  padding: 5px 9px;\n  border-left: 3px solid var(--bs-accent-2);\n  background: var(--bs-bg-soft);\n  color: var(--bs-text-2);\n  border-radius: 0 6px 6px 0;\n  font-size: 12.5px;\n}\n\n.bs-md code {\n  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;\n  font-size: 12px;\n  padding: 1px 4px;\n  border-radius: 4px;\n  background: var(--bs-bg-soft);\n  border: 1px solid var(--bs-border);\n}\n\n.bs-md .bs-pre {\n  background: var(--bs-bg-soft);\n  border: 1px solid var(--bs-border);\n  border-radius: 6px;\n  padding: 8px;\n  overflow-x: auto;\n  margin: 6px 0;\n}\n\n.bs-md .bs-pre code {\n  border: none;\n  padding: 0;\n  background: transparent;\n}\n\n.bs-md .bs-hr {\n  border: none;\n  border-top: 1px solid var(--bs-border);\n  margin: 9px 0;\n}\n\n.bs-md a {\n  color: var(--bs-accent-2);\n  text-decoration: none;\n}\n\n.bs-md a:hover {\n  text-decoration: underline;\n}\n\n.bs-table-wrap {\n  overflow-x: auto;\n  margin: 6px 0;\n}\n\n.bs-table {\n  width: 100%;\n  border-collapse: collapse;\n  font-size: 12px;\n}\n\n.bs-table th, .bs-table td {\n  border: 1px solid var(--bs-border);\n  padding: 4px 6px;\n  text-align: left;\n}\n\n.bs-table th {\n  background: var(--bs-bg-soft);\n  font-weight: 600;\n}\n\n.bs-ts {\n  display: inline-block;\n  border: none;\n  background: var(--bs-blue-soft);\n  color: var(--bs-accent-2);\n  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;\n  font-size: 11px;\n  font-weight: 600;\n  line-height: 1.4;\n  padding: 0 5px;\n  margin: 0 2px;\n  border-radius: 4px;\n  cursor: pointer;\n  vertical-align: baseline;\n  transition: filter 0.15s;\n}\n\n.bs-ts:hover {\n  filter: brightness(0.92);\n  text-decoration: underline;\n}\n\n.bs-toolbar {\n  display: flex;\n  flex-wrap: wrap;\n  align-items: center;\n  gap: 5px;\n  margin-top: 9px;\n  padding-top: 8px;\n  border-top: 1px solid var(--bs-border);\n}\n\n.bs-qa {\n  margin-top: 9px;\n  padding-top: 8px;\n  border-top: 1px solid var(--bs-border);\n}\n\n.bs-qa.full-view {\n  margin-top: 0;\n  padding-top: 0;\n  border-top: none;\n  display: flex;\n  flex-direction: column;\n}\n\n.bs-qa-header {\n  display: flex;\n  align-items: center;\n  justify-content: space-between;\n  gap: 6px;\n  margin-bottom: 6px;\n}\n\n.bs-qa-title {\n  font-size: 12px;\n  font-weight: 650;\n  color: var(--bs-text);\n}\n\n.bs-qa-actions {\n  display: flex;\n  align-items: center;\n  gap: 4px;\n}\n\n.bs-qa-chips {\n  display: flex;\n  flex-wrap: wrap;\n  gap: 5px;\n  margin-bottom: 7px;\n}\n\n.bs-chip {\n  border: 1px solid var(--bs-border);\n  background: var(--bs-bg-soft);\n  color: var(--bs-text-2);\n  font-size: 11px;\n  padding: 3px 8px;\n  border-radius: 999px;\n  cursor: pointer;\n  line-height: 1.4;\n  transition: all 0.15s;\n}\n\n.bs-chip:hover:not(:disabled) {\n  background: var(--bs-blue-soft);\n  border-color: var(--bs-accent-2);\n  color: var(--bs-accent-2);\n}\n\n.bs-chip:disabled {\n  opacity: 0.55;\n  cursor: not-allowed;\n}\n\n.bs-qa-empty {\n  font-size: 11.5px;\n  color: var(--bs-text-3);\n  padding: 8px;\n  text-align: center;\n  background: var(--bs-bg-soft);\n  border-radius: 7px;\n  margin-bottom: 7px;\n}\n\n.bs-qa-list {\n  display: flex;\n  flex-direction: column;\n  gap: 6px;\n  max-height: 220px;\n  overflow-y: auto;\n  margin-bottom: 7px;\n}\n\n.bs-qa-list.full {\n  max-height: 350px;\n  min-height: 180px;\n}\n\n.bs-qa-msg {\n  padding: 6px 8px;\n  border-radius: 7px;\n  font-size: 12.5px;\n}\n\n.bs-qa-msg.user {\n  background: var(--bs-accent-soft);\n  color: var(--bs-text);\n  align-self: flex-end;\n  max-width: 92%;\n}\n\n.bs-qa-msg.assistant {\n  background: var(--bs-bg-soft);\n  color: var(--bs-text);\n}\n\n.bs-qa-form {\n  display: flex;\n  gap: 6px;\n}\n\n.bs-input, .bs-select, .bs-textarea {\n  width: 100%;\n  border: 1px solid var(--bs-border);\n  background: var(--bs-bg);\n  color: var(--bs-text);\n  border-radius: 6px;\n  padding: 5px 8px;\n  font-size: 12px;\n  font-family: inherit;\n  outline: none;\n  transition: border-color 0.15s;\n}\n\n.bs-input:focus, .bs-select:focus, .bs-textarea:focus {\n  border-color: var(--bs-accent-2);\n}\n\n.bs-textarea {\n  resize: vertical;\n  min-height: 62px;\n}\n\n.bs-settings {\n  display: flex;\n  flex-direction: column;\n  gap: 9px;\n  max-height: 490px;\n  overflow-y: auto;\n  padding-right: 2px;\n}\n\n.bs-section {\n  border: 1px solid var(--bs-border);\n  border-radius: 8px;\n  padding: 8px 9px;\n  background: var(--bs-bg-soft);\n}\n\n.bs-section-title {\n  font-size: 12px;\n  font-weight: 650;\n  color: var(--bs-text);\n  margin-bottom: 7px;\n}\n\n.bs-field {\n  margin-bottom: 7px;\n}\n\n.bs-field:last-child {\n  margin-bottom: 0;\n}\n\n.bs-label {\n  display: block;\n  font-size: 11.5px;\n  color: var(--bs-text-2);\n  margin-bottom: 3px;\n}\n\n.bs-row {\n  display: flex;\n  gap: 6px;\n  align-items: center;\n}\n\n.bs-checkbox {\n  display: flex;\n  align-items: center;\n  gap: 6px;\n  font-size: 12px;\n  color: var(--bs-text);\n  cursor: pointer;\n}\n\n.bs-hint {\n  font-size: 11px;\n  color: var(--bs-text-3);\n  margin-top: 3px;\n  line-height: 1.45;\n}\n\n.bs-transcript-list {\n  display: flex;\n  flex-direction: column;\n  gap: 4px;\n  max-height: 330px;\n  overflow-y: auto;\n  margin-top: 6px;\n}\n\n.bs-seg {\n  display: flex;\n  align-items: flex-start;\n  gap: 6px;\n  padding: 3px 4px;\n  border-radius: 5px;\n  font-size: 12px;\n}\n\n.bs-seg:hover {\n  background: var(--bs-bg-soft);\n}\n\n.bs-seg-text {\n  color: var(--bs-text);\n  word-break: break-word;\n}\n\n.bs-danmaku-chip {\n  display: inline-block;\n  padding: 2px 6px;\n  margin: 2px 3px 2px 0;\n  font-size: 11px;\n  border-radius: 999px;\n  background: var(--bs-bg-soft);\n  border: 1px solid var(--bs-border);\n  color: var(--bs-text-2);\n}\n\n.bs-float-fab {\n  position: fixed;\n  right: 18px;\n  bottom: 84px;\n  z-index: 99998;\n  border: none;\n  border-radius: 999px;\n  background: linear-gradient(135deg, #fb7299 0%, #00aeec 100%);\n  color: #fff;\n  padding: 9px 14px;\n  font-size: 12.5px;\n  font-weight: 600;\n  box-shadow: 0 4px 14px rgba(0, 0, 0, 0.2);\n  cursor: pointer;\n}\n");
app.start().catch((err) => console.error('[BiliSummary]', err));

})();
