/**
 * Multi-protocol streaming LLM client & prompt builder.
 * Supports: OpenAI Chat Completions compatible, Google Gemini, Anthropic Claude.
 */

import { normalizeBaseUrl } from './config.js';
import { formatTimestamp, compactTranscript } from './bilibili.js';

const SOURCE_LABELS = {
  official_subtitle: '官方/人工字幕',
  ai_subtitle: 'B站 AI 字幕',
  asr_cloud: '云端 ASR 音频转写',
  asr_local: '本地 faster-whisper 转写',
  danmaku_only: '仅弹幕（无字幕/音频文本）',
};

export function getSourceLabel(sourceType) {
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
  '- **关键节点**：明确说明有无核心干货或转折节点；有则直接列出 `[mm:ss]` 节点，无则写「无明显关键节点」。',
  '- **争议内容**：明确指出有无争议观点、以偏概全、引战表达或弹幕分歧点（附 `[mm:ss]`）；无则写「无明显争议内容」。',
  '',
].join('\n');

export function buildSummaryMessages(bundle, config, mode = 'concise') {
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
      '按原视频推进顺序列出主要段落，每条以 `[mm:ss]` 开头概括本段内容。',
      '## 3. 论据链',
      '提炼核心观点及对应论据/数据/案例/限定条件，并附 `[mm:ss]` 时间戳。',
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
      '分主题列出关键概念、步骤、公式或方法，附 `[mm:ss]` 时间戳。',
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
      '按逻辑提炼 4-7 条要点，每条简洁有力并附 `[mm:ss]` 时间戳。',
      '## 章节速览',
      '按时间顺序列出 3-6 个主要分段（`[mm:ss] 主题：一句话说明`）。',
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

export function buildFollowupMessages(bundle, summaryText, history, question) {
  const { meta, sourceType, segments, danmaku } = bundle;
  const compact = compactTranscript(segments, { maxChars: 16000 });
  const sections = [
    `你是 B 站视频「${meta.title}」（UP主：${meta.uploader || '未知'}，来源：${getSourceLabel(sourceType)}）的问答助手。`,
    '请仅基于下方视频正文、弹幕信息和已有总结回答用户提问，引用关键时间点时使用 `[mm:ss]` 格式；如果视频未提及，请直接说明“视频中未提及”。',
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
export function parseSseDelta(protocol, jsonChunk) {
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

export function parseSseFinishReason(protocol, jsonChunk) {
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

export function isLengthTruncated(reason) {
  return reason === 'length' || reason === 'max_tokens' || reason === 'MAX_TOKENS';
}

export function buildContinueMessages(originalMessages, partialText) {
  const base = Array.isArray(originalMessages) ? [...originalMessages] : [];
  return [
    ...base,
    { role: 'assistant', content: String(partialText || '') },
    { role: 'user', content: '上一条回复被截断了，请直接从断开的位置无缝继续写完剩余内容，不要重复前面已写过的部分。' },
  ];
}

export function buildLlmRequest(messages, config, stream = true) {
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
export async function streamChat(messages, config, adapter, { onDelta, onMeta, signal } = {}) {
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

export async function testConnection(config, adapter) {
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
