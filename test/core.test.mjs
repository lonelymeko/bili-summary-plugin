import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

import { md5 } from '../src/core/md5.js';
import {
  signWbiParams,
  parsePageContext,
  chooseSubtitleTrack,
  parseDanmakuXml,
  compactTranscript,
  exportSrt,
  formatTimestamp,
} from '../src/core/bilibili.js';
import {
  parseSseDelta,
  parseSseFinishReason,
  isLengthTruncated,
  buildLlmRequest,
  buildSummaryMessages,
  buildFollowupMessages,
} from '../src/core/llm.js';
import {
  normalizeAsrResponse,
  buildDeepSeekAsrUrl,
  isDeepSeekAsrConfig,
  resampleMonoLinear,
  encodePcm16Wav,
  sliceAudioSamples,
  transcribeViaDeepSeekAsr,
} from '../src/core/asr.js';
import { renderMarkdown, parseTimestampToSeconds } from '../src/ui/markdown.js';
import { mergeConfig, validateLlmConfig } from '../src/core/config.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test('MD5 matches RFC 1321 test vectors', () => {
  assert.equal(md5(''), 'd41d8cd98f00b204e9800998ecf8427e');
  assert.equal(md5('abc'), '900150983cd24fb0d6963f7d28e17f72');
  assert.equal(md5('message digest'), 'f96b697d7cb7938d525a2f31aaf161d0');
  assert.equal(md5('你好B站'), md5('你好B站'));
  assert.match(md5('你好B站'), /^[0-9a-f]{32}$/);
});

test('WBI signing is deterministic and strips special chars', () => {
  const q1 = signWbiParams({ bvid: "BV1xx!'()*", cid: 123, aid: 456 }, '7cd084941338484aae1ad9425b84077c', '4932caff0ff746eab6f01bf08b70ac45', 1700000000);
  const q2 = signWbiParams({ cid: 123, aid: 456, bvid: 'BV1xx' }, '7cd084941338484aae1ad9425b84077c', '4932caff0ff746eab6f01bf08b70ac45', 1700000000);
  assert.equal(q1, q2);
  assert.match(q1, /^aid=456&bvid=BV1xx&cid=123&wts=1700000000&w_rid=[0-9a-f]{32}$/);
});

test('parsePageContext handles video, multi-part, bangumi, and watchlater URLs', () => {
  assert.deepEqual(
    parsePageContext('https://www.bilibili.com/video/BV1cj8c6jE7f/?spm_id_from=333'),
    { kind: 'bvid', bvid: 'BV1cj8c6jE7f', page: 1, key: 'BV1cj8c6jE7f_p1' }
  );
  assert.deepEqual(
    parsePageContext('https://www.bilibili.com/video/BV1cj8c6jE7f?p=3'),
    { kind: 'bvid', bvid: 'BV1cj8c6jE7f', page: 3, key: 'BV1cj8c6jE7f_p3' }
  );
  assert.deepEqual(
    parsePageContext('https://www.bilibili.com/bangumi/play/ep123456'),
    { kind: 'ep', epId: 123456, page: 1, key: 'ep123456' }
  );
  assert.deepEqual(
    parsePageContext('https://www.bilibili.com/list/watchlater?bvid=BV1YTnb6XETo&p=2'),
    { kind: 'bvid', bvid: 'BV1YTnb6XETo', page: 2, key: 'BV1YTnb6XETo_p2' }
  );
  assert.equal(parsePageContext('https://www.bilibili.com/'), null);
});

test('chooseSubtitleTrack prefers human zh > ai-zh > other human > other ai', () => {
  const aiEn = { lan: 'ai-en', lan_doc: 'English (AI)', ai_type: 1 };
  const aiZh = { lan: 'ai-zh', lan_doc: '中文（自动生成）', ai_type: 1 };
  const humanEn = { lan: 'en-US', lan_doc: 'English', ai_type: 0 };
  const humanZh = { lan: 'zh-CN', lan_doc: '中文（简体）', ai_type: 0 };

  assert.equal(chooseSubtitleTrack([aiEn, aiZh, humanEn, humanZh]).lan, 'zh-CN');
  assert.equal(chooseSubtitleTrack([aiEn, aiZh, humanEn]).lan, 'ai-zh');
  assert.equal(chooseSubtitleTrack([aiEn, humanEn]).lan, 'en-US');
  assert.equal(chooseSubtitleTrack([aiEn, aiZh], 'ai-en').lan, 'ai-en');
  assert.equal(chooseSubtitleTrack([]), null);
});

test('parseDanmakuXml deduplicates repeated comments and finds 30s hotspots', () => {
  const xml = `<i>
    <d p="12.5,1,25,16777215,1700000000,0,abc,1">前方高能</d>
    <d p="15.0,1,25,16777215,1700000001,0,def,2">前方高能</d>
    <d p="20.0,1,25,16777215,1700000002,0,ghi,3">哈哈哈 &amp; 绝了</d>
    <d p="65.2,1,25,16777215,1700000003,0,jkl,4">地点:重庆</d>
  </i>`;
  const dm = parseDanmakuXml(xml);
  assert.equal(dm.total, 4);
  assert.equal(dm.hotspots[0].start, 0);
  assert.equal(dm.hotspots[0].count, 3);
  assert.deepEqual(dm.repeated, [{ text: '前方高能', count: 2 }]);
  assert.equal(dm.entries[2].text, '哈哈哈 & 绝了');
});

test('compactTranscript groups segments and exportSrt formats timestamps', () => {
  const segs = [
    { start: 0, end: 3.5, text: '大家好' },
    { start: 4, end: 8, text: '今天讲 AI 总结插件' },
    { start: 25, end: 30, text: '第二部分讲音频转写' },
  ];
  const compact = compactTranscript(segs, { blockSeconds: 18 });
  assert.equal(compact.blockCount, 2);
  assert.equal(compact.truncated, false);
  assert.match(compact.text, /\[00:00\] 大家好 今天讲 AI 总结插件/);
  assert.match(compact.text, /\[00:25\] 第二部分讲音频转写/);

  const srt = exportSrt(segs);
  assert.match(srt, /1\n00:00:00,000 --> 00:00:03,500\n大家好/);
  assert.equal(formatTimestamp(3661), '1:01:01');
});

test('parseSseDelta supports OpenAI, Gemini, and Anthropic formats', () => {
  assert.equal(
    parseSseDelta('openai', { choices: [{ delta: { content: '你好' } }] }),
    '你好'
  );
  assert.equal(
    parseSseDelta('openai', { choices: [{ message: { content: '完整' } }] }),
    '完整'
  );
  assert.equal(
    parseSseDelta('gemini', { candidates: [{ content: { parts: [{ text: '世界' }] } }] }),
    '世界'
  );
  assert.equal(
    parseSseDelta('anthropic', { type: 'content_block_delta', delta: { text: '!' } }),
    '!'
  );
});

test('buildLlmRequest creates valid URL and headers per protocol', () => {
  const msgs = [{ role: 'system', content: 'sys' }, { role: 'user', content: 'hi' }];
  const gReq = buildLlmRequest(msgs, {
    protocol: 'gemini',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta/',
    model: 'gemini-2.5-flash',
    apiKey: 'AIza123',
  }, true);
  assert.match(gReq.url, /streamGenerateContent\?alt=sse&key=AIza123$/);

  const aReq = buildLlmRequest(msgs, {
    protocol: 'anthropic',
    baseUrl: 'https://api.anthropic.com/v1',
    model: 'claude-3-5-sonnet-20241022',
    apiKey: 'sk-ant',
  }, true);
  assert.equal(aReq.url, 'https://api.anthropic.com/v1/messages');
  assert.equal(aReq.headers['x-api-key'], 'sk-ant');
});

test('normalizeAsrResponse parses verbose_json and plain text', () => {
  const res = normalizeAsrResponse({
    segments: [{ start: 1.2, end: 3.4, text: '测试转写' }],
  });
  assert.equal(res.segments.length, 1);
  assert.equal(res.segments[0].text, '测试转写');
  assert.match(res.transcript, /\[00:01\] 测试转写/);

  const plain = normalizeAsrResponse({ text: '整段文本' });
  assert.equal(plain.segments[0].text, '整段文本');
});

test('renderMarkdown escapes HTML XSS and converts timestamps to buttons', () => {
  const html = renderMarkdown(
    '## 标题\n- 要点 [01:25] <script>alert(1)</script>\n- 长视频 [1:02:03] **加粗**\n- 反引号 `[00:37]` 与 `00:45`\n- 范围 [00:00-00:30] 与 `[01:00]-[01:30]` 与 `02:00-02:30`\n- 代码 `foo_bar()`'
  );
  assert.doesNotMatch(html, /<script>/);
  assert.match(html, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
  assert.match(html, /<button type="button" class="bs-ts" data-sec="85"[^>]*>01:25<\/button>/);
  assert.match(html, /<button type="button" class="bs-ts" data-sec="3723"[^>]*>1:02:03<\/button>/);
  assert.match(html, /<button type="button" class="bs-ts" data-sec="37"[^>]*>00:37<\/button>/);
  assert.doesNotMatch(html, /<code>\[00:37\]<\/code>/);
  assert.match(html, /<button type="button" class="bs-ts" data-sec="45"[^>]*>00:45<\/button>/);
  assert.match(html, /<button type="button" class="bs-ts" data-sec="0"[^>]*>00:00<\/button>-<button type="button" class="bs-ts" data-sec="30"[^>]*>00:30<\/button>/);
  assert.match(html, /<button type="button" class="bs-ts" data-sec="60"[^>]*>01:00<\/button>-<button type="button" class="bs-ts" data-sec="90"[^>]*>01:30<\/button>/);
  assert.match(html, /<button type="button" class="bs-ts" data-sec="120"[^>]*>02:00<\/button>-<button type="button" class="bs-ts" data-sec="150"[^>]*>02:30<\/button>/);
  assert.match(html, /<code>foo_bar\(\)<\/code>/);
  assert.match(html, /<strong>加粗<\/strong>/);
  assert.equal(parseTimestampToSeconds('02:30'), 150);
});

test('DeepSeek ASR URL builder, resampling, WAV encoder, and 75s chunker', () => {
  assert.equal(buildDeepSeekAsrUrl('https://api.deepseek.com'), 'https://api.deepseek.com/v1/tools/asr');
  assert.equal(buildDeepSeekAsrUrl('https://api.deepseek.com/v1'), 'https://api.deepseek.com/v1/tools/asr');
  assert.equal(buildDeepSeekAsrUrl('https://api.deepseek.com/v1/tools/asr'), 'https://api.deepseek.com/v1/tools/asr');
  assert.equal(isDeepSeekAsrConfig(mergeConfig({})), true);
  assert.equal(isDeepSeekAsrConfig({ asrProtocol: 'openai', asrPreset: 'groq', asrBaseUrl: 'https://api.groq.com/openai/v1' }), false);

  const src = new Float32Array([0, 0.5, 1, 0.5, 0, -0.5]);
  const resampled = resampleMonoLinear(src, 32000, 16000);
  assert.equal(resampled.length, 3);

  const wav = encodePcm16Wav(new Float32Array([0, 0.5, -0.5, 1]), 16000);
  assert.equal(wav.byteLength, 44 + 4 * 2);
  const view = new DataView(wav);
  assert.equal(String.fromCharCode(view.getUint8(0), view.getUint8(1), view.getUint8(2), view.getUint8(3)), 'RIFF');
  assert.equal(String.fromCharCode(view.getUint8(8), view.getUint8(9), view.getUint8(10), view.getUint8(11)), 'WAVE');
  assert.equal(view.getUint16(22, true), 1); // mono
  assert.equal(view.getUint32(24, true), 16000); // 16kHz
  assert.equal(view.getUint16(34, true), 16); // 16-bit PCM

  const longSignal = new Float32Array(200 * 16000);
  const chunks = sliceAudioSamples(longSignal, 16000, 75);
  assert.equal(chunks.length, 3);
  assert.equal(chunks[0].startSec, 0);
  assert.equal(chunks[0].endSec, 75);
  assert.equal(chunks[1].startSec, 75);
  assert.equal(chunks[1].endSec, 150);
  assert.equal(chunks[2].startSec, 150);
  assert.equal(chunks[2].endSec, 200);
});

test('transcribeViaDeepSeekAsr runs chunks concurrently and preserves chronological order', async () => {
  const sampleRate = 16000;
  // 250s -> 4 chunks: 0-75, 75-150, 150-225, 225-250
  const fakeSamples = new Float32Array(250 * sampleRate);
  let inFlight = 0;
  let maxInFlight = 0;
  const delays = [60, 10, 25, 5];

  const adapter = {
    async uploadAudio({ filename }) {
      const m = filename.match(/part(\d+)\.wav$/);
      const idx = Number(m[1]);
      inFlight += 1;
      if (inFlight > maxInFlight) maxInFlight = inFlight;
      await new Promise((r) => setTimeout(r, delays[idx] || 5));
      inFlight -= 1;
      return { status: 200, data: JSON.stringify({ text: `第${idx}段内容` }) };
    },
  };

  const progress = [];
  const res = await transcribeViaDeepSeekAsr(
    new ArrayBuffer(8),
    { bvid: 'BV1test' },
    { asrBaseUrl: 'https://api.deepseek.com/v1', apiKey: 'sk-test', asrModel: 'deepseek-asr' },
    adapter,
    {
      concurrency: 3,
      decodeAudio: async () => ({ samples: fakeSamples, sampleRate }),
      onProgress: (msg) => progress.push(msg),
    }
  );

  assert.ok(maxInFlight > 1, `Expected concurrent execution, got maxInFlight=${maxInFlight}`);
  assert.ok(maxInFlight <= 3, `Expected concurrency<=3, got maxInFlight=${maxInFlight}`);
  assert.deepEqual(
    res.segments.map((s) => ({ start: s.start, text: s.text })),
    [
      { start: 0, text: '第0段内容' },
      { start: 75, text: '第1段内容' },
      { start: 150, text: '第2段内容' },
      { start: 225, text: '第3段内容' },
    ]
  );
  assert.ok(progress.some((p) => p.includes('并发 3')));
  assert.ok(progress.some((p) => p.includes('已完成 4/4 段')));
});

test('config merge defaults to DeepSeek Cloud ASR and migrates legacy off state', () => {
  const fresh = mergeConfig({});
  assert.equal(fresh.model, 'deepseek-v4-flash');
  assert.equal(fresh.asrMode, 'cloud');
  assert.equal(fresh.asrPreset, 'deepseek');
  assert.equal(fresh.asrProtocol, 'deepseek');
  assert.equal(fresh.asrBaseUrl, 'https://api.deepseek.com/v1');
  assert.equal(fresh.asrModel, 'deepseek-asr');

  const migrated = mergeConfig({ asrMode: 'off' });
  assert.equal(migrated.asrMode, 'cloud');
  assert.equal(migrated.asrPreset, 'deepseek');

  const explicitOff = mergeConfig({ asrMode: 'off', asrConfigUserSet: true });
  assert.equal(explicitOff.asrMode, 'off');
});

test('config merge migrates legacy maxTokens=2048 and validates', () => {
  const migrated = mergeConfig({ maxTokens: 2048 });
  assert.equal(migrated.maxTokens, 0);

  const explicit = mergeConfig({ maxTokens: 2048, maxTokensUserSet: true });
  assert.equal(explicit.maxTokens, 2048);

  const cfg = mergeConfig({ apiKey: '', provider: 'ollama', baseUrl: 'http://127.0.0.1:11434/v1', model: 'qwen2.5:7b' });
  assert.equal(validateLlmConfig(cfg).ok, true);
  assert.equal(validateLlmConfig(mergeConfig({ apiKey: '' })).ok, false);
});

test('maxTokens=0 omits limit on OpenAI/Gemini and defaults to 8192 on Anthropic', () => {
  const msgs = [{ role: 'user', content: 'hi' }];
  const oReq = JSON.parse(buildLlmRequest(msgs, { protocol: 'openai', baseUrl: 'https://api.openai.com/v1', model: 'gpt-4o', apiKey: 'k', maxTokens: 0 }).body);
  assert.equal('max_tokens' in oReq, false);

  const gReq = JSON.parse(buildLlmRequest(msgs, { protocol: 'gemini', baseUrl: 'https://generativelanguage.googleapis.com/v1beta', model: 'gemini-2.5-flash', apiKey: 'k', maxTokens: 0 }).body);
  assert.equal('maxOutputTokens' in gReq.generationConfig, false);

  const aReq = JSON.parse(buildLlmRequest(msgs, { protocol: 'anthropic', baseUrl: 'https://api.anthropic.com/v1', model: 'claude-3-5-sonnet-20241022', apiKey: 'k', maxTokens: 0 }).body);
  assert.equal(aReq.max_tokens, 8192);

  const oExp = JSON.parse(buildLlmRequest(msgs, { protocol: 'openai', baseUrl: 'https://api.openai.com/v1', model: 'gpt-4o', apiKey: 'k', maxTokens: 4096 }).body);
  assert.equal(oExp.max_tokens, 4096);
});

test('Gemini thought parts are filtered and finish_reason truncation is detected', () => {
  assert.equal(
    parseSseDelta('gemini', {
      candidates: [{ content: { parts: [{ text: '内部思考', thought: true }, { text: '正式回答' }] } }],
    }),
    '正式回答'
  );
  assert.equal(parseSseFinishReason('openai', { choices: [{ finish_reason: 'length' }] }), 'length');
  assert.equal(parseSseFinishReason('gemini', { candidates: [{ finishReason: 'MAX_TOKENS' }] }), 'MAX_TOKENS');
  assert.equal(parseSseFinishReason('anthropic', { type: 'message_delta', delta: { stop_reason: 'max_tokens' } }), 'max_tokens');
  assert.equal(isLengthTruncated('length'), true);
  assert.equal(isLengthTruncated('MAX_TOKENS'), true);
  assert.equal(isLengthTruncated('max_tokens'), true);
  assert.equal(isLengthTruncated('stop'), false);
});

test('buildSummaryMessages includes opening sharp verdict in all built-in modes', () => {
  const bundle = {
    meta: { title: '测试视频', uploader: 'UP主', duration: 300 },
    sourceType: 'ai_subtitle',
    segments: [{ start: 10, end: 20, text: '这里是测试字幕' }],
    danmaku: null,
  };
  const cfg = mergeConfig({ customPrompt: '' });
  for (const mode of ['concise', 'bililens', 'study']) {
    const msgs = buildSummaryMessages(bundle, cfg, mode);
    const sys = msgs[0].content;
    assert.match(sys, /## 开头锐评/);
    assert.match(sys, /情绪输出/);
    assert.match(sys, /内容价值/);
    assert.match(sys, /关键节点/);
    assert.match(sys, /争议内容/);
    // Verdict must appear before the rest of the sections
    assert.ok(sys.indexOf('## 开头锐评') < sys.indexOf('严格原则'));
  }
});

test('buildFollowupMessages handles empty summary and includes danmaku hotspots', () => {
  const bundle = {
    meta: { title: '争议话题视频', uploader: '测试UP', duration: 200 },
    sourceType: 'ai_subtitle',
    segments: [{ start: 30, end: 45, text: '一个有争议的观点' }],
    danmaku: {
      total: 120,
      hotspots: [{ label: '00:30-01:00', count: 40 }],
      repeated: [{ text: '离谱', count: 12 }],
      entries: [],
    },
  };
  const withoutSummary = buildFollowupMessages(bundle, '', [], '哪里有争议？');
  assert.doesNotMatch(withoutSummary[0].content, /【已有总结】/);
  assert.match(withoutSummary[0].content, /【弹幕互动信号】/);
  assert.match(withoutSummary[0].content, /00:30-01:00\(40条\)/);
  assert.match(withoutSummary[0].content, /「离谱」×12/);

  const withSummary = buildFollowupMessages(bundle, '已有总结内容', [{ role: 'user', content: '上一问' }], '这一问');
  assert.match(withSummary[0].content, /【已有总结】/);
  assert.equal(withSummary.at(-1).content, '这一问');
});

test('built artifacts exist and are valid', () => {
  const usPath = path.join(ROOT, 'dist/userscript/bili-ai-summary.user.js');
  const usText = fs.readFileSync(usPath, 'utf8');
  assert.match(usText, /^\/\/ ==UserScript==/);
  assert.match(usText, /@grant\s+GM_xmlhttpRequest/);
  assert.match(usText, /bili-ai-summary-host/);
  assert.match(usText, /开头锐评/);
  assert.match(usText, /toggle-chat/);
  assert.match(usText, /quick-ask/);
  assert.ok(!usText.includes('__CSS_TEXT__'), 'Userscript must not contain unreplaced __CSS_TEXT__');

  const extDir = path.join(ROOT, 'dist/extension');
  const manifest = JSON.parse(fs.readFileSync(path.join(extDir, 'manifest.json'), 'utf8'));
  assert.equal(manifest.manifest_version, 3);
  const contentJs = fs.readFileSync(path.join(extDir, 'content.js'), 'utf8');
  assert.match(contentJs, /开头锐评/);
  assert.match(contentJs, /toggle-chat/);
  assert.match(contentJs, /quick-ask/);
  assert.ok(!contentJs.includes('__CSS_TEXT__'), 'Extension content.js must not contain unreplaced __CSS_TEXT__');
  for (const file of ['content.js', 'background.js', 'popup.html', 'popup.js', 'icons/icon16.png', 'icons/icon48.png', 'icons/icon128.png']) {
    assert.ok(fs.existsSync(path.join(extDir, file)), `Missing ${file}`);
  }
});

test('userscript mounts cleanly into Bilibili sidebar and registers menus', async () => {
  const usPath = path.join(ROOT, 'dist/userscript/bili-ai-summary.user.js');
  const usText = fs.readFileSync(usPath, 'utf8');

  function makeEl(tag, id = '') {
    const classes = new Set();
    const el = {
      tagName: tag.toUpperCase(),
      id,
      textContent: '',
      innerHTML: '',
      children: [],
      parentElement: null,
      style: {},
      classList: {
        add: (...names) => names.forEach((n) => classes.add(n)),
        remove: (...names) => names.forEach((n) => classes.delete(n)),
        contains: (n) => classes.has(n),
        toggle: (n, force) => (force === undefined ? (classes.has(n) ? classes.delete(n) : classes.add(n)) : force ? classes.add(n) : classes.delete(n)),
      },
      get isConnected() {
        return Boolean(this.parentElement);
      },
      get firstChild() {
        return this.children[0] || null;
      },
      appendChild(child) {
        child.parentElement = el;
        this.children.push(child);
        return child;
      },
      prepend(child) {
        child.parentElement = el;
        this.children.unshift(child);
        return child;
      },
      insertBefore(child, ref) {
        child.parentElement = el;
        const idx = this.children.indexOf(ref);
        if (idx === -1) this.children.push(child);
        else this.children.splice(idx, 0, child);
        return child;
      },
      remove() {
        if (this.parentElement) {
          this.parentElement.children = this.parentElement.children.filter((c) => c !== el);
          this.parentElement = null;
        }
      },
      getAttribute: () => null,
      addEventListener() {},
      querySelector(sel) {
        if (sel === '#danmukuBox') return this.children.find((c) => c.id === 'danmukuBox') || null;
        if (sel === '#bs-root') return this.children.find((c) => c.id === 'bs-root') || null;
        return null;
      },
      attachShadow() {
        const sr = makeEl('shadow-root');
        el.shadowRoot = sr;
        return sr;
      },
    };
    return el;
  }

  const danmakuBox = makeEl('div', 'danmukuBox');
  const rightInner = makeEl('div', 'right-inner');
  rightInner.appendChild(danmakuBox);
  const body = makeEl('body');
  const docEl = makeEl('html');
  const menus = [];
  const loadListeners = [];
  let ssrPending = true;
  let playerHydrated = false;

  const mockDocument = {
    body,
    documentElement: docEl,
    readyState: 'interactive',
    createElement: (tag) => makeEl(tag),
    getElementById: (id) => rightInner.children.find((c) => c.id === id) || null,
    querySelector: (sel) => {
      if (sel === '[data-server-rendered]') return ssrPending ? {} : null;
      if (sel.includes('.bpx-player-ctrl-btn')) return playerHydrated ? {} : null;
      if (sel.includes('.right-container-inner')) return rightInner;
      return null;
    },
  };

  const sandbox = {
    console,
    document: mockDocument,
    window: {
      addEventListener(event, fn) {
        if (event === 'load') loadListeners.push(fn);
      },
      player: null,
    },
    location: { href: 'https://www.bilibili.com/video/BV1cj8c6jE7f/', pathname: '/video/BV1cj8c6jE7f/' },
    history: { pushState() {}, replaceState() {} },
    getComputedStyle: () => ({ backgroundColor: 'rgba(0, 0, 0, 0)' }),
    MutationObserver: class { observe() {} disconnect() {} },
    setInterval: () => 0,
    setTimeout: (fn) => {
      // Trigger immediately only for short settle/poll timers, not the 6000ms load safety cap
      fn();
      return 0;
    },
    URL,
    TextEncoder,
    TextDecoder,
    Uint8Array,
    Uint32Array,
    DataView,
    GM_getValue: (_k, def) => def,
    GM_setValue: () => {},
    GM_xmlhttpRequest: () => {},
    GM_registerMenuCommand: (label) => menus.push(label),
  };

  // Override setTimeout so the 6s safety timeout doesn't fire prematurely before SSR completes
  const pendingTimers = [];
  sandbox.setTimeout = (fn, ms = 0) => {
    if (ms >= 5000) {
      pendingTimers.push(fn);
      return pendingTimers.length;
    }
    return setTimeout(fn, 0);
  };

  vm.runInNewContext(usText, sandbox, { filename: 'bili-ai-summary.user.js' });
  await new Promise((r) => setTimeout(r, 20));

  // Before hydration finishes, MUST NOT mutate .right-container-inner
  assert.equal(rightInner.children.length, 1, 'Must wait for SSR hydration before inserting into sidebar');
  assert.equal(rightInner.children[0], danmakuBox);
  assert.deepEqual(menus, ['一键总结当前 B站视频', '打开 B站总结设置（API Key）']);

  // Now simulate Vue SSR hydration completing
  mockDocument.readyState = 'complete';
  ssrPending = false;
  playerHydrated = true;
  for (const fn of loadListeners) fn();
  await new Promise((r) => setTimeout(r, 40));

  const host = rightInner.children[0];
  assert.equal(host.id, 'bili-ai-summary-host', 'Card must mount right before #danmukuBox after hydration');
  assert.equal(rightInner.children[1], danmakuBox);
  assert.equal(host.classList.contains('dark'), false, 'Transparent body must not trigger dark mode');
  assert.ok(host.shadowRoot.children[0].textContent.includes('--bs-accent'), 'Shadow DOM must contain injected CSS');
  const rootHtml = host.shadowRoot.children[1].innerHTML;
  assert.match(rootHtml, /B站总结/);
  assert.match(rootHtml, /一键总结/);
  assert.match(rootHtml, /继续向 AI 提问/);
});
