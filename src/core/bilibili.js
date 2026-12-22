/**
 * Bilibili metadata, WBI signing, subtitle, danmaku, and DASH audio extractor.
 * Ported & adapted from local skills:
 *   - ~/.agents/skills/bili-watch/scripts/bili_watch.py
 *   - ~/.codex/skills/bilibili-video-parser/scripts/bilibili_extract.py
 */

import { md5 } from './md5.js';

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

export function getMixinKey(orig) {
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
export function signWbiParams(params, imgKey, subKey, nowSec = null) {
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

export function formatTimestamp(seconds) {
  const s = Math.max(0, Math.floor(Number(seconds) || 0));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  if (h > 0) {
    return `${h}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}`;
  }
  return `${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}`;
}

export function formatSrtTime(seconds) {
  const millis = Math.max(0, Math.round((Number(seconds) || 0) * 1000));
  const h = Math.floor(millis / 3600000);
  const m = Math.floor((millis % 3600000) / 60000);
  const s = Math.floor((millis % 60000) / 1000);
  const ms = millis % 1000;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')},${String(ms).padStart(3, '0')}`;
}

export function exportSrt(segments) {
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
export function parsePageContext(urlString) {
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

export async function getWbiKeys(forceRefresh = false) {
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

export async function fetchVideoMetadata(ctx) {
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
export function chooseSubtitleTrack(subtitles, preferredLang = 'auto') {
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

export function normalizeSubtitleBody(payload) {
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

export async function fetchSubtitles(meta, adapter, preferredLang = 'auto') {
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
export function parseDanmakuXml(xmlText, limit = 300) {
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

export async function fetchDanmaku(cid, adapter, limit = 300) {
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
export async function fetchDashAudioInfo(meta) {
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
export async function downloadAudioBytes(audioInfo, adapter, maxBytes = 24 * 1024 * 1024) {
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
export function compactTranscript(segments, options = {}) {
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
